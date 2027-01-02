# Changelog

*Italiano: questo file · English: [CHANGELOG.en.md](CHANGELOG.en.md)*

Tutte le modifiche rilevanti a omp-studio-app.
Formato basato su [Keep a Changelog](https://keepachangelog.com/it/1.1.0/),
versionamento secondo [Semantic Versioning](https://semver.org/lang/it/).

La sezione `[Unreleased]` è il parcheggio dei lavori completati ma non ancora
rilasciati: vengono chiusi in una versione con `npm run release -- <versione>`.

## [Unreleased]

## [2.1.0] - 2027-01-02

### Added

- **Design: Percorso nel browser** — In Impostazioni → Generale puoi scegliere di seguire i nuovi screenshot anche in Studio Design e affiancarli al prototipo. La scheda resta in chat (BRW-013, SD-052). <!-- mostra: settings/general -->

- **Prestazioni: Diagnostica con più agenti** — Il rapporto locale mostra i tempi di risposta a tasti e clic, i rallentamenti dei fotogrammi e il carico delle sessioni senza registrare il testo digitato (PERF-021).

- **Design: Componenti reali nelle tavole** — Prova componenti Svelte 5 e React con dati, stili e varianti senza modificare il progetto. Ogni versione conserva la pagina compilata (SD-049…SD-051).

- **Coda: Leggi i task senza aprire l’editor** — Nell’elenco sotto il composer e in bacheca, «Leggi» espande il testo completo. Puoi copiarlo, confrontare più task aperti e modificarli dalla matita. In bacheca modello e direttive vanno a capo senza tagli (CMP-093).
- **Agenti: Lavoro parallelo** — Mentre l'agente lavora, «Esegui in parallelo» nel menu di invio affida il messaggio a una copia che conosce già la chat e può modificare i file. Da A margine fai lo stesso con «Fallo fare», oppure scrivi `/tan`. Una riga in chat mostra a che punto è, con il suo «Ferma»: lo Stop della chat non lo tocca. Non parte in modalità Piano. Richiede omp 19.9.2 (VSUB-025…VSUB-030, CMP-094, CMP-095).
- **Composer: Metti in pausa** — Accanto a Stop sospendi agente, subagenti e lavori paralleli, e li riprendi da dove erano. Un comando già avviato finisce comunque; i messaggi scritti nel frattempo partono alla ripresa. Richiede omp 19.9.2 (CMP-096).
- **Agenti: Logo del provider** — Accanto al modello di ogni subagente c'è il logo del provider, come nel selettore dei modelli (VSUB-023).
- **Impostazioni: Una finestra nuova, ventuno pagine** — Le Impostazioni sono divise in sei gruppi: Modelli e account, Interfaccia, Chat e task, Progetti, Connessioni, Attività e diagnosi. Cerchi con ⌘/Ctrl+K, torni indietro con la freccia e in fondo a ogni pagina trovi «Vedi anche». Ruoli, Provider e Modelli gratuiti sono in cima, dove servono; le vecchie sezioni Companion, Accessibilità e Uso di Studio vivono dentro Generale, Aspetto e Statistiche (IMP-001, IMP-012, IMP-013). <!-- mostra: settings/general -->
- **Impostazioni: Ruoli e provider si salvano subito** — Ogni scelta di modello, riserva o provider vale all'istante, con «Annulla» e il valore di prima se il salvataggio non riesce. Non c'è più «Salva modifiche» (IMP-014). <!-- mostra: settings/roles -->
- **Impostazioni: Collegare un provider senza terminale** — L'accesso e la chiave API si fanno in un campo di Studio, con il terminale solo come ripiego. La chiave resta fuori da log e argomenti dei processi (IMP-015, SAL-003, SAL-004, SET-040). <!-- mostra: settings/providers -->
- **Impostazioni: Nascondere un modello dai selettori** — In Provider togli un modello dagli elenchi di Studio senza toccare la configurazione di omp: resta assegnato dove era in uso e compare ancora da terminale (IMP-016). <!-- mostra: settings/providers -->
- **Impostazioni: Modelli gratuiti in ordine tuo** — Trascini i modelli del pool e delle riserve; al posto di «Fissa» c'è un ordine manuale, con «Torna all'ordine di Studio». Puoi escludere anche un intero provider dai gratuiti (IMP-017, FREE-031, FREE-032). <!-- mostra: settings/models/free -->
- **Impostazioni: Il modello della chat si sceglie senza aprire le Impostazioni** — `/model`, la quota finita e Ctrl+Alt+M aprono il selettore da solo: un modello è una voce anche se arriva da più account, filtrabile per costo, visione e ragionamento (IMP-018). <!-- mostra: settings/roles -->
- **Impostazioni: Dispositivi in mappa, con guida al server** — Computer, telefoni e server in una mappa sola; aggiunta guidata con codice, QR e file del server già pronti. Accesso agenti e Aggiornamenti vivono nella stessa finestra (IMP-003, IMP-004, IMP-009).
- **Impostazioni: Aggiornamento guidato del server** — In Dispositivi, Studio avvisa quando il server di collegamento è rimasto a una versione precedente, anche se funziona ancora. Copi il comando da eseguire sul server o le istruzioni per un agente (R-MI-104). <!-- mostra: settings/devices -->
- **Impostazioni: Editor e terminale con i caratteri della macchina** — Scegli tra i caratteri a larghezza fissa installati e vedi l'anteprima mentre cambi misura, tabulazione o minimappa (IMP-013).
- **Impostazioni: Studio Doctor mostra i permessi** — Su macOS dice cosa concedere e apre il pannello di Sistema; il rapporto si copia o si porta a un agente con un clic (IMP-013).

### Changed

- **Coda: Direttive iniziali più precise** — Modalità Piano, Discussione & Requisiti, Soluzione Minimale e Ricerca Web Online seguono le indicazioni più recenti dei provider: dicono cosa aspetta la tua approvazione, chiedono solo ciò che il codice non chiarisce e citano le fonti con data. I testi che hai modificato restano i tuoi; i task già in coda propongono «Aggiorna».
- **Prestazioni: Comandi pesanti in fila** — Compilazioni, controlli dei tipi e test avviati dagli agenti non si accavallano più: gli altri aspettano il loro turno e partono comunque dopo un tempo massimo. Scegli quanti insieme in Impostazioni → Prestazioni (PERF-023). <!-- mostra: settings/backgroundJobs -->
- **Prestazioni: Compilazioni e test in coda** — In chat puoi vedere perché un comando aspetta, avviarlo subito o annullarlo. Dalla barra di stato raggiungi le chat coinvolte. In Impostazioni → Prestazioni vedi il carico e cambi il limite anche per le sessioni aperte. Automatico tiene conto della RAM disponibile. Alla scadenza il comando parte comunque (PERF-023, PERF-031…034). <!-- mostra: settings/backgroundJobs -->
- **Prestazioni: Chat ferme** — Una chat nascosta e senza lavori da 30 minuti chiude il suo processo e libera memoria. Si riapre da sola quando ci torni o le scrivi. Il tempo si cambia, o si disattiva, in Impostazioni → Prestazioni (PERF-026). <!-- mostra: settings/backgroundJobs -->
- **Prestazioni: Git dentro Studio** — Stato, differenze e file ignorati si leggono senza avviare ogni volta il programma `git`. Commit, push e merge restano a Git (PERF-028).
- **Prestazioni: Progetti su un'altra macchina** — Il pannello Git si apre con una richiesta sola e fra i computer viaggiano solo le parti cambiate (PERF-029).
- **Prestazioni: Design e prototipi separati dalla chat** — Su macOS le tavole e i prototipi del Laboratorio girano in una vista a parte e non rallentano più la scrittura in chat (PERF-030).
- **Agenti: Letture raggruppate** — Dopo tre letture singole di fila l'agente riceve un promemoria per raggruppare le successive (PERF-025).
- **Prestazioni: Chat simultanee** — Studio accorpa gli aggiornamenti dei subagenti e rimanda la colorazione del codice e il disegno dei diagrammi fuori vista (PERF-022).
- **Prestazioni: Lavoro in secondo piano** — Git, editor, storico e copie collegate evitano letture ripetute. Le anteprime visibili del Laboratorio e le richieste del composer hanno precedenza (PERF-022).
- **Prestazioni: Finestre e macchine collegate** — Le bozze Ask riusano le immagini già inviate e Remote prepara di nuovo solo le parti cambiate dei progetti (PERF-022).
- **Chat: Messaggi in attesa** — Sopra il composer vedi quando partirà ogni messaggio. Puoi modificarlo, ritirarlo o anticiparlo direttamente nella bolla (CMP-092).
- **Design: Approva dalla chat** — Se approvi la proposta o chiedi di implementarla, l’agente registra il via libera sulla versione scelta e sulla specifica senza chiederti un altro clic (SD-048).
- **Composer: Immagini uguali ovunque** — Companion, task e Remote trattano le immagini come la chat: il badge nel testo, senza miniature sopra. Con più allegati si apre la raccolta (CMP-091).
- **Macchine: Sposta una chat anche se l'agente lavora** — Scegli «Interrompi e sposta»: agente e subagenti si fermano, chat e modifiche passano sull'altro computer e il lavoro riprende lì da solo. Oppure aspetti che finisca, come prima (R-MI-101).
- **Macchine: Spostamento visibile su entrambi i computer** — Conferma, avanzamento ed errori stanno in un solo riquadro, uguale su tutti e due. Puoi rispondere, riprovare o annullare da quello che hai davanti (R-MI-102).
- **Macchine: Guidi la chat anche dopo averla spostata** — Il computer di partenza resta sulla chat e la controlla per intero, mentre lavora sull'altro. Se non si apre, puoi riportarla indietro con i suoi file (R-MI-102).

### Fixed

- **Coda: Direttive nella tua lingua** — I testi iniziali delle direttive, con nome e descrizione, seguono la lingua dell'interfaccia. Quelli che hai modificato restano come li hai scritti.
- **Coda: Direttive tue anche nei task creati dagli agenti** — Quando un agente aggiunge un task con Piano, Discussione, Minimale o Ricerca, vale il testo che hai personalizzato.
- **Design: Cronologia leggibile con più direttive** — L'elenco delle versioni mostra la tua richiesta senza i testi delle direttive iniziali, anche quando sono più di una.
- **Chat: Tabelle più pulite al passaggio del mouse** — Nelle tabelle mostrate come testo la riga sotto il puntatore non si colora più. L'evidenziazione resta nella vista a griglia (GRA-026).
- **Remote: Cursore nella chat** — Quando si apre la tastiera, il campo scorre per mantenere visibile la riga che stai scrivendo, anche nelle bozze lunghe (R-REM-04, R-REM-29).
- **Git: Nuovo ramo mentre main lavora** — La scheda «Nuovo ramo» si apre anche se l'agente di main sta lavorando. Prima tornavi subito su main (RAM-029).
- **Git: Elimina ramo con cartella sparita** — Il ramo si elimina anche se la sua cartella è già stata cancellata a mano. Se Git rifiuta, leggi il motivo e il ramo non compare tra quelli chiusi (RAM-043).
- **Agenti: Richieste dell'agente sempre visibili** — La proposta di aprire un ramo isolato e la revisione del brief compaiono sopra la conversazione anche quando la chat non ha una scheda in cui mostrarle. Prima l'agente aspettava senza che tu vedessi la domanda. Hai davvero 30 minuti per rispondere, non 5; se l'agente viene fermato la richiesta si chiude e un avviso lo dice (RAM-044, R-LAB-09).
- **Agenti: Lo Stop ferma anche i subagenti** — Prima sembravano fermi ma continuavano a lavorare e a modificare i file (VSUB-024).
- **Aggiornamenti: Nessun computer torna indietro** — Aprendo gli aggiornamenti Studio controlla prima il computer che stai usando. Un altro computer con una versione più recente non viene più riportato a quella vecchia (AGG-015).
- **Aggiornamenti: Niente più errore 403** — Studio cerca e scarica gli aggiornamenti con il tuo accesso GitHub, se è collegato. Senza, quando GitHub limita le richieste della rete, leggi a che ora riprovare (AGG-016).
- **Macchine: La chat si sposta di nuovo** — Lo spostamento non si ferma più con «Invalid session transcript», nemmeno dopo aver cambiato titolo. Se una chat non si può spostare, Studio lo dice prima di fermare l'agente (R-MI-14, R-MI-101).
- **Macchine: Riapertura dopo lo spostamento** — Studio aspetta che la chat si apra davvero sull'altro computer, anche se è lento, e poi riprende il lavoro. Se non si apre, «Riapri» ci riprova senza spostarla di nuovo (R-MI-101).
- **Macchine: La finestra segue la chat in corso** — Se un altro computer apre una chat su questo, una finestra ferma su una chat vuota la mostra da sola. Se stavi usando un'altra chat, un avviso ti propone di aprirla (R-MI-103).
- **Chat: Scorciatoie leggibili** — Il tasto indicato dentro i pulsanti colorati ora si legge.
- **Chat: Nome della regola applicata** — Quando una regola automatica richiama l'agente, la chat ne mostra il nome invece di «Regole di contesto: nessuna» (OMP-11).

### Removed

- **Composer: Dettatura** — Il pulsante del microfono non c'è più e Studio non chiede più l'accesso al microfono (OMP-06).
## [2.0.2] - 2026-12-30

### Added

- **Chat: Tabelle che si adattano al contenuto** — Leggi spiegazioni, esiti, quote e confronti anche in una chat stretta. Dal menu a tre punti puoi tornare alla griglia, cercare, copiare o scaricare. Nei casi dubbi Studio invia un estratto a `@smol`, salvo in modalità Solo locale (GRA-026, GRA-027).

- **Agenti: Subagenti e quota esaurita** — Se il modello di un subagente non ha più quota, Studio usa subito il ripiego e ti dice quando si azzera. Se quel modello lo hai chiesto tu, l'agente ti domanda prima cosa fare (SUB-010…012).
- **Chat: Audio, video e 3D generati** — Quello che l'agente genera si ascolta, si guarda o si ruota direttamente in chat, sotto il suo lavoro. Serve omp 19.9 (OMP-10).
- **Remote: Design e storico** — Dal telefono puoi provare le tavole, commentare un punto, approvare una versione e riprendere una chat dallo storico (R-REM-45, R-REM-47).

- **Git: Un ramo nuovo è una chat vuota** — Il + apre subito la chat normale: scrivi e parti. Ramo e cartella nascono col primo messaggio e il nome lo sceglie Studio. Da «Parte da main» cambi base, apri un ramo esistente o ne fai un prototipo (RAM-029, RAM-030).
- **Git: Unisci in main con un clic** — A lavoro finito la chat ti chiede se unire. Se main sta lavorando o aspetta una tua risposta, Studio unisce appena può, prima del prossimo task in coda e anche con la finestra nascosta (RAM-033, RAM-034).
- **Git: Annulla e ripristina i rami** — «Annulla» riporta main, ramo e cartella com'erano. In «Tutti i rami» trovi per 30 giorni quelli chiusi di recente, uniti o eliminati, con i loro file locali (RAM-036, RAM-037, RAM-038).
- **Git: Conflitti risolti nel ramo** — Se main ha cambiato le stesse righe, l'agente del ramo mette insieme le due versioni e rifà i test senza toccare main. Poi scegli tu se parlarne con main o unire così (RAM-035).
- **Impostazioni: Intelligenza locale sul Mac** — Sui Mac compatibili puoi usare Apple Intelligence per nomi di corsie e prototipi, titoli di task e sessioni, classificazione e riscrittura in chat. Scegli Automatica, Solo omp o Solo locale in Processi in background (LOC-001…003). <!-- mostra: settings/backgroundJobs -->

- **Domande: Rispondi più tardi** — Se chiudi Studio con una domanda in attesa, alla ripresa della sessione il modulo si riapre da solo. L'ultima domanda rimasta senza risposta ha anche il pulsante «Rispondi ora» (ASK-033, ASK-034).
- **Design: La tavola si vede nascere** — Mentre l'agente lavora, le parti ancora da scrivere sono pietra in caratteri nella loro posizione vera e si scoprono quando arrivano davvero. Vedi quale parte sta scrivendo e quando la versione è finita, anche se l'agente si ferma a farti una domanda; fino ad allora non si può approvare (SD-031).
- **Design: Più agenti sulla stessa tavola** — L'agente può affidare tavole diverse, o parti diverse della stessa tavola, a più subagenti insieme: tutto finisce nella stessa versione. Chi scriverebbe sopra il lavoro di un altro viene fermato (SD-035).
- **Design: L'agente prova le tavole in Studio** — L'agente clicca, scrive, trascina e misura dentro la tavola e ne cattura le immagini, anche a metà di un'animazione, senza aprire il suo browser e senza toglierti la tastiera mentre scrivi (SD-039, SD-041).
- **Design: Ricomincia e scorciatoie** — «Ricomincia» riporta un prototipo allo stato iniziale. Ctrl+PagSu e Ctrl+PagGiù passano da una tavola all'altra anche mentre scrivi; il doppio clic fuori dalla tavola torna alla lavagna completa (SD-026, SD-034).

### Changed

- **Agenti: Subagenti leggibili** — Sopra il composer vedi per ogni subagente cosa sta facendo, cosa gli è stato chiesto, cosa ha risposto e con chi parla. Fine ed errori in chat sono una riga: un clic, anche su quella di creazione, apre lì il dettaglio, pure nelle chat riaperte (VSUB-013…022).
- **Composer: Contesto più preciso** — Il pannello del contesto separa messaggi, risposte, ragionamento e strumenti, e la somma coincide col totale. Mostra anche a che punto la chat si compatta da sola e il preset dei modelli attivo. Serve omp 19.9 (OMP-08, OMP-09).
- **Coda: Avvia nel ramo aperto** — Se premi «Avvia» in un ramo nuovo o fermo, il task parte lì, anche se era salvato per main. Se quel ramo sta lavorando, Studio ne crea uno nuovo. Fra due computer, aggiornali entrambi (RAM-040).
- **Git: Barra dei rami più pulita** — Ogni ramo mostra il nome e al massimo un segno: al lavoro, in attesa, aspetta te, pronto. Passaci sopra per leggere lo stato e trovare i pulsanti (RAM-031).
- **Git: Rami chiusi da soli dopo l'unione** — Studio toglie cartella e ramo senza chiederti altro, anche sull'altro computer e su GitHub se lì non c'è lavoro in più. Se il computer è spento lo fa quando torna in linea (RAM-036, RAM-039).
- **Chat: Immagini nella frase** — Dopo l’invio, la miniatura resta accanto al nome come nel composer, senza allargare le righe. Puoi aprirla con un clic o da tastiera. Le foto senza richiamo restano dentro la bolla (CMP-089).
- **Design: Zoom e scorrimento più comodi** — Lo zoom è graduale e resta fermo sotto il puntatore, anche sopra un prototipo. Un clic sulla percentuale alterna 100% e adattato, come Ctrl+0; Spazio o il tasto centrale trascinano la vista, che non perde più le tavole. Due versioni affiancate scorrono insieme (SD-043…SD-047).
- **Design: Ritorno alle lavagne recenti** — Quando cambi progetto, le ultime tre lavagne restano pronte con la tavola aperta, lo zoom e lo stato del prototipo. Al ritorno Studio controlla se ci sono novità senza ricaricare le tavole invariate (SD-042).
- **Coda: Unione dei task più pulita** — Quando unisci più task, il nuovo contiene i testi numerati e le foto, senza codici. Al salvataggio gli originali escono dalla coda, anche su Remote e sugli altri computer, e «Annulla» li rimette. Se la preparazione è «Al salvataggio», la riscrittura parte da sola, tiene conto dell'unione e propone anche il titolo. Non ci sono più «Unisci con…» e l'interruttore per eliminare gli originali (CMP-088).
- **Design: Interruttori uguali ovunque** — Tutti gli interruttori hanno la stessa forma a pillola del menu Assistente del progetto (GRA-021).
- **Modelli: Nuovo selettore** — I provider stanno in una colonna di loghi e si aprono con un clic o con ← e →, senza scorrere tutto l'elenco. Il modello in uso ha la riga colorata, la legenda in fondo non c'è più e i risultati entrano ed escono in modo fluido mentre scrivi. Vale ovunque scegli un modello, anche da Remote (GRA-023).
- **Progetti: Ricerche con testo evidenziato** — In tutte le ricerche le lettere trovate hanno un fondo nel colore del tema, che le copre mentre scrivi e si ritira quando cancelli (GRA-024).
- **Progetti: Niente più contorni colorati** — Ricerche, campi, pulsanti e righe non mostrano più il riquadro colorato quando li selezioni, su desktop e Remote. Con la tastiera il controllo attivo si riconosce da un velo neutro (GRA-022).
- **Design: Prima le bozze, poi il codice** — Quando chiedi delle varianti l'agente ha l'indicazione di mostrarti subito bozze semplici, fermarsi e aspettare la tua scelta prima di rifinire o toccare il codice. La scheda si apre appena comincia a scrivere, anche per un design nuovo (SD-037, SD-038, SD-040).
- **Design: Una scheda per ogni design** — Ogni design ha la propria scheda accanto ai file, col suo nome. Gli altri si aprono dal menu «…» o con `/design` (SD-033).
- **Design: Barra riordinata** — A sinistra la versione, al centro la tavola, a destra le azioni, con Affianca e Approva sempre in vista. Lo zoom sta sulla tela (SD-032).
- **Design: Cambio di versione immediato** — Tornare a una versione già vista non ricarica nulla e ritrovi il prototipo come l'avevi lasciato. Si muovono solo le tavole cambiate, e una tavola si apre crescendo dal suo posto (SD-025, SD-026, SD-027, SD-029).
- **Design: Riscontro a ogni azione** — Approva, rinomina, specifica, archivio e Porta in chat mostrano l'attesa e l'esito dove hai premuto. Se qualcosa non riesce puoi riprovare senza riscrivere (SD-030).
- **Design: Prototipi più rapidi** — L'agente scrive gli stili comuni una volta per design e corregge una sola parte senza rimandare l'intera tavola (SD-036).
- **Composer: Righe sempre alla stessa distanza** — Quando inserisci un comando con `/`, un file o un allegato, lo spazio tra le righe non aumenta più, in chat e nel companion (CMP-087).
- **Chat: Avvisi solo quando serve** — L'avviso a fine risposta compare per una verifica fallita e non risolta, una domanda scaduta o qualcosa che l'agente ti segnala. Una verifica solo citata in uno script o in una ricerca non lo fa più comparire (Gate R40).
- **Notifiche: Meno toast dall'altro computer** — «Ha salvato la sessione» non compare più: Studio ti avvisa solo se il salvataggio fallisce o tarda oltre 10 secondi. Le altre conferme si vedono una volta sola, anche se cambi ramo, e un errore chiuso con la X non torna (IMP-006).
- **Notifiche: Un solo toast quando salvi un task** — Su un progetto di un altro computer vedi solo «Task salvato», per 3 secondi invece di 5. La coda ti avvisa soltanto se c'è un errore o se l'altro computer non conferma entro 10 secondi (IMP-006).
- **Notifiche: Nuovi toast** — Toast e avvisi sopra il composer hanno un solo stile e si impilano: vedi il più recente, gli altri spuntano dietro e col puntatore si apre tutto. Lo sfondo a puntini si ritira con il tempo che resta, da 3 a 5 secondi. Si vedono anche sopra le finestre aperte (GRA-025).
- **Remote: Solo i rami aperti** — Sul telefono l'elenco di un progetto mostra solo i rami aperti in Studio, non più quelli archiviati o chiusi (R-REM-40).
- **Remote: Progetti e nuova chat** — Vedi subito i rami attivi e le domande, rispondi un passo alla volta sopra il campo di scrittura e gestisci la coda del progetto in una schermata dedicata (R-REM-41, R-REM-42, R-REM-43, R-REM-46).
- **Macchine: Meno avvisi di connessione** — Se l'altro computer cade o torna in linea mentre non ci lavori, non compare più nulla. Se cade durante un lavoro, lo dice solo la sua chat dopo 30 secondi, e l'avviso sparisce quando torna (R-MI-51, IMP-008).
- **Macchine: Commit in arrivo solo nel loro progetto** — L'avviso dei commit arrivati dall'altro computer compare solo se stai guardando quel progetto. Lo stesso vale per copie unite e aggiornamenti bloccati (R-MI-51).
- **Composer: Comandi in ordine d'uso** — Scrivendo `/` trovi prima i comandi e le skill che usi di più, contando anche gli altri computer collegati. A parità viene prima chi comincia con le lettere scritte. Vale in chat, nei task, nel Companion e su Remote (CMP-090).
- **Remote: Tema del sistema** — Sul telefono l'aspetto segue chiaro e scuro del sistema e cambia da solo. In Impostazioni › Aspetto puoi fissarlo chiaro o scuro, oppure seguire il tema di Studio (R-REM-48).
 - **Companion: L'esito in una riga** — Accanto ai progetti da leggere vedi l'inizio della risposta dell'agente, non più l'avviso di fine turno. Vale anche per il riepilogo sul telefono (CPN-008).
- **Macchine: Il passaggio fra computer resta dentro la GUI** — Quando passi a un altro computer, il π di pietra e la rotta compaiono solo nella colonna della chat, come un vetro leggero che lascia vedere la conversazione sfocata sotto. File ed editor restano visibili (R-MI-81).

### Fixed

- **Git: Unione nella chat del ramo** — Dopo il clic, «Unisci» si disattiva e la chat mostra lo stato nella lingua di Studio, anche quando l’unione avviene su un altro computer (RAM-042).
- **Companion: Nomi dei rami uguali alla barra** — Nell'elenco delle domande la corsia mostra il nome della barra dei rami (`main`, il titolo del lavoro in corso) invece di «Principale» o «wt-23» (RAM-003, CPN-011).
- **Chat: Immagini nei task** — Quando avvii un task, le anteprime restano nel punto in cui hai inserito le immagini nel composer, senza ripetere il nome del file nel testo (CMP-089).
- **Domande: Sempre visibili** — Se apri una chat già ferma su una domanda, anche da un altro computer, la domanda compare subito con gli ultimi messaggi. Prima restava «sta pensando» finché non fermavi l'agente. Anche il ramo segnala che aspetta te invece di sembrare al lavoro (ASK-035).
- **Chat: Niente messaggi fra agenti** — I messaggi che i subagenti si scambiano, come «Irc Relay», non compaiono più nella chat: li leggi nel subagente (VSUB-014).
- **Chat: Conteggio dei subagenti** — La riga dei subagenti usa il singolare quando è uno solo e non conta più quelli falliti o fermati fra i completati: li indica a parte (VSUB-020).
- **Git: Menu contestuale in Tutti i rami** — Con il clic destro puoi gestire un ramo come dal suo badge, anche se è nascosto dalla barra, senza prima aprirlo (RAM-029).
- **Coda: Avvio dei task condivisi fra computer** — Avviare, modificare, spostare o eliminare da un altro computer o dal telefono un task presente su più computer agisce sempre sulla copia giusta. Prima poteva fallire con «does not belong to project» (R-REM-19).
- **Coda: Task sempre del progetto** — Un task salvato dall'agente mentre lavora su un ramo finisce nella coda del progetto. Prima restava nella cartella del ramo e non si trovava più (RAM-040).
- **Git: Eliminare un ramo con file locali** — Dopo un'unione, se la cartella del ramo contiene file ignorati, la domanda li elenca e puoi confermare. Prima dava errore a ogni tentativo (RAM-015).
- **Git: Commit di fine turno con file ignorati** — Una cartella che Git comincia a ignorare durante il lavoro non blocca più il commit automatico e non lo rallenta (R-MI-73).
- **Remote: Passaggi in diretta** — Mentre l’agente lavora, vedi gli ultimi cinque passaggi come in Studio, senza la ripetizione dell’ultima riga della risposta (R-REM-44).
- **Design: Nuova versione dopo una risposta** — Quando rispondi a una domanda dell’agente, anche dopo aver riaperto Studio, la prima modifica alle tavole crea una nuova versione invece di aggiornare la precedente (SD-017).
- **Agenti: Piano e /loop dopo /reload** — Con omp 19.8.15 e successivi `/reload` non toglie più all'agente lo strumento per inviare il piano, e un ciclo `/loop` resta in pausa senza inviare un altro giro (OMP-03).
- **Modelli: Immagini nei modelli personalizzati** — I modelli che aggiungi a un provider e quelli gratuiti trovati da Studio non sono più segnati «solo testo»: decide omp, oppure scegli tu accanto a ogni modello. Quelli che avevi aggiunto a mano vanno portati su «Immagini: auto».
- **Modelli: Logo StepFun** — I provider StepFun e Step Plan hanno il loro logo.
- **Macchine: Meno richieste a riposo** — Quando le copie di un progetto e le schede aperte non cambiano, Studio evita di ripetere i controlli Git della chat e di reinviare all'altro computer lo stesso elenco di file (PERF-003, PERF-004).
- **Macchine: Rami chiusi che restavano in barra** — Un ramo chiuso su un computer non compare più nella barra dei rami dell'altro (RAM-005, RAM-017).
- **Macchine: Falso avviso «un altro processo omp»** — Quando un lavoro parte dall'altro computer in una chat nuova, la chat non dice più che la sessione è occupata e non eredita il titolo di quella precedente. Se apri una conversazione a metà turno, i messaggi precedenti compaiono da soli alla fine (R-MI-07).
- **Macchine: Conteggi e aperture corretti** — La tessera di un progetto conta i rami di tutti i computer, i file di un ramo chiuso non risultano più «già aperti» altrove e un task programmato presente su due computer conta una volta sola (R-MI-12, R-MI-13, IMP-011).
- **Macchine: Task al reset segnati come persi** — Un computer non giudica più i task programmati nella coda di un altro usando la propria quota.
- **Macchine: «Altre macchine» senza doppioni** — Nell'elenco dei rami quel gruppo mostra solo i rami che qui non hai (RAM-017).
- **Macchine: Menu senza azioni impossibili** — Sui file di un altro computer non compaiono più «Mostra nella cartella» e «Apri nel terminale», che agivano su questo (R-MI-06).
- **Macchine: Storico aggiornato** — Mentre guardi un progetto sull'altro computer, le sue nuove sessioni compaiono da sole nello storico.
- **Progetti: Due cartelle dello stesso repository** — Se le hai entrambe in barra, il selettore dei progetti le elenca tutte e due (R-MI-21).
- **Laboratorio: Prototipi sull'altro computer** — Un prototipo creato in un progetto dell'altro computer si apre subito, e chiuderlo o riaprirlo vale su entrambi. Aggiorna entrambi i computer (R-MI-06).
- **Agenti: Assistente delle automazioni sul computer giusto** — Per un progetto dell'altro computer l'assistente legge le cartelle, usa i modelli e scrive gli script là, non più qui (R-MI-06).
- **Macchine: «Stesso progetto» fra Windows e Mac** — La conferma data su un computer vale anche sull'altro, senza ripetere la domanda. Aggiorna entrambi i computer (R-MI-44).
- **Coda: Stessi task ovunque** — La coda nel popover del progetto mostra i task di tutti i computer e il Companion elenca una volta sola quelli condivisi (R-MI-13).
- **Coda: Reset passati da scollegato** — Un task «al reset» consegnato dopo la scadenza resta in coda e aspetta la tua scelta, come quelli a orario. «Avvia ora» funziona anche dall'altro computer (R-MI-15).
- **Coda: Stesso percorso su due computer** — Due computer con il progetto nella stessa identica cartella non confondono più le loro code (R-MI-15).
- **Progetti: Riordino delle tessere** — Una tessera si sposta anche quando mostra la copia dell'altro computer, e resta dove l'hai messa (R-MI-12).
- **Macchine: Conflitti su un computer spento** — Non tengono più accesa l'attenzione: il segnale torna quando il computer è di nuovo raggiungibile (R-MI-11).
- **Macchine: Storico dopo uno spostamento** — Una sessione spostata su un altro computer ha una riga per ciascuno, e ogni riga apre la sua (F29).
- **Macchine: Rami presenti solo altrove** — L'elenco completo dei rami mostra anche quelli che esistono solo sull'altro computer. In barra compaiono solo se là sono aperti (RAM-005, RAM-017).
- **Macchine: Rami eliminati che restavano in elenco** — Se il collegamento cade mentre un ramo cambia sull'altro computer, alla riconnessione l'elenco dei rami si aggiorna da solo (RAM-005).
- **Notifiche: Scorciatoie bloccate dopo un avviso** — Dopo il primo avviso Ctrl+Alt+K, Ctrl+Tab e le altre scorciatoie globali smettevano di rispondere fino al riavvio. Ora funzionano sempre, anche con un avviso a schermo (GRA-025, CMP-080).
- **Progetti: Ctrl+Tab col puntatore sui rami** — Ctrl+Tab e le altre scorciatoie globali rispondono anche mentre è aperto il riquadro di un ramo o l'elenco dei suggerimenti con `/` e `@` (TPR-040).
- **Notifiche: Toast che non sparivano** — Se chiudevi un avviso con la X, quelli dopo potevano restare a schermo per sempre. Ora il tempo riparte sempre.
- **Macchine: Errori leggibili dall'altro computer** — Quando un'azione non riesce sull'altro computer vedi il motivo, non più «[object Object]» (R-MI-79).
- **Companion: Ogni progetto una volta sola** — Con `#` un progetto presente su più computer compare una volta, come nella barra, e il task va nella copia di questo computer. Le cartelle spostate o cancellate non compaiono più fra i progetti chiusi (CPN-009).
- **Companion: Task per l'altro computer** — Un task per un progetto che hai solo sull'altro computer collegato arriva nella sua coda, invece di dare errore (CPN-010).
- **Design: Margini simmetrici nei tooltip** — Tooltip, menu e liste compatte non lasciano più spazio vuoto a destra quando la barra di scorrimento non serve (D8).
- **Coda: Auto-avvio con la chat aperta altrove** — Una chat ferma lasciata aperta sull'altro computer non blocca più i task. La coda aspetta ancora se da lì l'agente lavora, c'è una domanda o è appena partito un messaggio, e ora scrive il motivo dell'attesa (R-MI-18).
- **Coda: Task su un ramo nuovo** — Un task con un suo ramo parte davvero: prima il ramo veniva creato e chiuso subito (R-MI-13).
- **Coda: Titoli stabili fra computer** — I titoli dei task non spariscono e non si rigenerano più a ogni scambio fra due computer. Una modifica al testo ha sempre la precedenza e un titolo scritto a mano resta. Aggiorna entrambi i computer (R-MI-12).
- **Chat: Ripresa senza ricaricare** — Quando riprendi una sessione, gli ultimi messaggi restano fermi a schermo mentre arriva il resto della conversazione, senza sparire e ricomparire (RSE-008).

### Removed

- **Git: Finestra «Nuovo ramo»** — Sostituita dalla chat vuota che apre il +. Tolti anche l'avviso sopra la barra dei rami e la domanda «Eliminare il ramo?» dopo un'unione dalla barra (RAM-029, RAM-032, RAM-036).
- **Chat: Avvisi su push e file delicati** — Studio non segnala più `git push`, cancellazioni e modifiche a file come `package.json`, né aggiunge un avviso scritto dal modello smol. I suggerimenti di risposta restano (Gate R40).
## [2.0.1] - 2026-12-28

### Added

- **Coda: Preparazione intelligente** — Scegli per progetto un modello e uno dei tre livelli di preparazione, su richiesta o al salvataggio. Puoi autorizzare file e conversazioni, confrontare la proposta con l’originale e scegliere quali suggerimenti usare prima di salvare o avviare (CMP-083, CMP-084). <!-- mostra: settings/assistant -->

### Changed

- **Composer: Nuovo task** — A chat vuota trovi il pulsante sotto il campo centrato, durante la conversazione accanto a Nuova chat. Con Ctrl+Alt+K apri un task e dal menu «…» puoi convertire un messaggio già scritto (CMP-080).
- **Coda: Modifica e salvataggio** — Un clic sulla riga apre la modifica. Con `/` scegli anche le direttive. Esc, Ctrl+Invio, la X e Torna alla chat salvano senza conferma, con possibilità di annullare. Per partire usa Avvia (CMP-081, CMP-082).
- **Aggiornamenti: Versioni e novità separate** — Nella barra in basso le versioni aprono sempre la finestra degli aggiornamenti; «N novità» è un pulsante a parte che apre le novità (AGG-010).
- **Aggiornamenti: Numero delle Nightly** — Le Nightly contano sopra l'ultima stabile: dopo la 2.0.0 arrivano 2.0.0.4, 2.0.0.5 e così via. Chi ha una 2.1.0.x passa prima dalla 2.1.0.3, poi riceve le nuove senza reinstallare (AGG-011).
- **Coda: Conferma nel menu** — Se elimini un task con il tasto destro, la conferma compare nel menu stesso, al posto della voce (COM-019).
- **Companion: Solo le domande vere** — Una risposta che finisce con una domanda compare fra quelle da leggere, come lavoro concluso. Rispondi con testo libero o con gli stessi suggerimenti che trovi sopra il composer della chat (CPN-007).
- **Git: Comandi più leggibili** — Sotto il pulsante principale vedi che cosa sta facendo Git, da quanti secondi e com'è finita. Frecce, contatori, file e commit si animano quando cambiano; gli errori si possono chiudere (RAM-028).
- **Aggiornamenti: Ricerca nelle novità** — All'apertura puoi scrivere subito e il campo attivo ha una riga colorata sotto, senza più il riquadro (AGG-014).
- **Chat: Skill invocate** — La riga «Skill invocata» non compare più: resta il tuo messaggio con il nome della skill, anche quando riapri la chat (CMP-086).

### Fixed

- **Chat: Prima la descrizione del lavoro** — Nelle righe compatte degli strumenti, il file o il comando occupa solo lo spazio che resta dopo la descrizione dell’agente (ATT-004).
- **Macchine: Errore 500 cambiando progetto** — Tornando su un progetto di un altro computer con file aperti nell’editor, Studio non si blocca più con la pagina «500» e le chat restano aperte (R-MI-84).
- **Remote: Coda contata una volta** — Un progetto aperto su più computer resta una riga sola anche subito dopo l’avvio di Studio, quindi i suoi task non compaiono più due volte. «Salva come lavoro» mostra lo stesso conteggio (R-REM-17, R-REM-19).
- **Agenti: Elenco dei subagenti aperto** — Nella barra sopra il composer la sezione aperta ha una tinta neutra al posto della sottolineatura colorata (VSUB-012).
- **Coda: Conteggio nella barra** — Il numero in basso conta una volta sola i task dei progetti aperti su più computer e non include più quelli già eliminati (R-MI-13, R-MI-15).
- **Macchine: Ramo occupato per errore** — Un lavoro già finito su un altro computer, o una risposta che termina con una domanda, non impedisce più di avviare un task sullo stesso ramo (R-MI-94).
- **Coda: Avviso di salvataggio** — «Task salvato» si chiude da solo dopo 6 secondi; resta aperto finché ci tieni sopra il puntatore (CMP-082).
- **Coda: Evidenziazione dei task** — Nella schermata iniziale si evidenzia solo la riga intera, non anche il testo (CMP-081).
- **Composer: Margini dei menu** — Nei menu «…», del ruolo e del modello le voci hanno margini uguali ai lati, restano su una riga e scorre un solo elenco.
- **Chat: Invio immediato** — Premendo Invio il messaggio compare subito e il campo si svuota, senza aspettare i controlli sul progetto e sugli altri computer. Se l'invio non riesce, il testo torna nel campo (CMP-085).
- **Git: Comandi in corso dopo un cambio di progetto** — Se lanci push, pull o un altro comando e passi a un altro progetto, al ritorno lo trovi ancora in corso oppure con il suo esito. Resta anche il messaggio di commit che stavi scrivendo (RAM-028).
- **Aggiornamenti: Ricontrolla** — Puoi cercare di nuovo aggiornamenti anche quando ce n'è già uno in attesa, di Studio o di omp. Se è uscita una versione più recente di quella scaricata, Studio propone la nuova (AGG-012).
- **Aggiornamenti: Avanzamento sugli altri computer** — Mentre Studio si scarica su un altro computer ne vedi la barra di avanzamento. Serve questa versione anche su quel computer (AGG-013).
## [2.0.0] - 2026-12-27

### Added

- **Aggiornamenti: Dalla 1.11 alla 2.0** — Cambia il modo di seguire un lavoro, dalla prima idea alla pull request. Con Studio Design puoi provare e confrontare le proposte dell’agente prima di approvarle. In chat segui le prove nel browser e controlli le risposte; dalla barra dei rami passi da un lavoro all’altro. Per continuare a lavorare fra computer, aggiorna tutti quelli collegati: devono avere la stessa versione di Studio. Per usare Studio Remote sul telefono, aggiorna anche il relay.
- **Design: Studio Design** — Con `/design` riapri le proposte dell’agente, provi i prototipi e confronti due versioni affiancate alla stessa scala. Puoi staccare la vista in una finestra. Dopo il controllo visivo dell’agente, il design si apre al centro. Scegli per progetto se conservare le versioni nell’archivio di Studio o nel repository, con l’ultima in una cartella a tua scelta. Studio non crea rami né commit nella cronologia del progetto. Le versioni si sincronizzano anche con il computer abbinato (SD-002, SD-004, SD-005, SD-013…015). <!-- immagine: assets/novita/design.webp -->
- **Design: Due agenti sullo stesso design** — Due agenti possono lavorare sullo stesso design da chat diverse senza sovrascriversi (SD-021).
- **Design: Versioni e posizione** — Le versioni appena salvate seguono il design quando sposti l’archivio. Ogni sottomodulo ha i suoi design. Puoi provare i prototipi interattivi direttamente sulla tela (SD-004, SD-015).
- **Design: Porta in chat** — Provi le opzioni di un prototipo e con un clic versione, tavola e stato completo delle opzioni entrano nel composer, con lo spazio per il tuo feedback. Niente parte finché non invii (SD-019).
- **Design: Rendi interattiva** — Su una tavola ferma chiedi di poterla provare: ci lavora un agente a parte, che legge il progetto senza modificarlo, e la chat resta libera (SD-021).
- **Design: Dall'approvazione all'app** — Approvata una versione, l'agente scrive l'elenco di ciò che l'app deve avere. Lo rivedi, escludi ciò che non serve e a lavoro finito vedi riga per riga cosa c'è e cosa manca (SD-009…011). Propone anche come creare o aggiornare `DESIGN.md` e `PRODUCT.md` (SD-023).
- **Impostazioni: Grafica delle misure** — Scegli se quota, contesto e statistiche si vedono a caratteri o come barre piene (GRA-012). <!-- mostra: settings/appearance -->
- **Chat: SVG disegnati** — Un blocco SVG nella risposta si vede come disegno; «Codice» mostra il sorgente (GRA-017).
- **Impostazioni: Uso di Studio** — Vedi quali funzioni di Studio usi e quali mai, in 7, 30 o 90 giorni: progetti, più rami insieme, file aperti dall'albero o citati dall'agente, anteprime e prototipi, risposte da Companion e telefono. I conteggi restano sul computer, senza testi né percorsi; puoi spegnerli o copiarne il riepilogo per l'agente (USO-001…009). <!-- mostra: settings/usage --> <!-- immagine: assets/novita/uso.webp -->
- **Chat: Segui il percorso di un diagramma** — Nella Lavagna un diagramma di flusso si percorre un passo alla volta, con i pulsanti o con le frecce. Ai bivi scegli tu il ramo (ANT-015).
- **Chat: Ultimo diagramma valido** — Se il diagramma contiene un errore, la Lavagna indica la riga da correggere e mostra in grigio l’ultima versione valida, se disponibile (ANT-013, ANT-014).
- **Chat: Errori nei diagrammi** — L’agente riceve la segnalazione dell’errore con la riga da correggere (ANT-016).
- **Agenti: Perché un subagente si è fermato** — Al posto dell'errore grezzo la chat dice la causa, l'ultimo passo riuscito e i file modificati, da aprire con un clic. Chi si è fermato per lo stesso motivo sta in una voce sola (VSUB-010).
- **Aggiornamenti: Una finestra sola** — Aggiorna Studio e omp insieme, qui e sui computer collegati, con un solo riavvio per computer. Durante lo scarico vedi la percentuale vera e, se ci sono agenti al lavoro, puoi farti avvisare quando finiscono (AGG-001, AGG-006…008). <!-- immagine: assets/novita/aggiornamenti.webp -->
- **Aggiornamenti: Finestra leggibile** — Aggiornamenti e Novità hanno uno sfondo opaco per mantenere il testo leggibile sopra la chat (AGG-001, AGG-004).
- **Aggiornamenti: Altri computer e novità** — Dalla stessa finestra aggiorni anche computer con versioni precedenti o su altri canali. Sulle versioni più vecchie può aggiornarsi solo Studio. Le novità corrispondono alla versione proposta e gli errori di rete spariscono al ripristino della connessione (AGG-003, AGG-007).
- **Aggiornamenti: Novità per area** — Prima di aggiornare vedi che cosa cambia; dopo il riavvio la barra in basso dice quante novità ci sono. Le filtri per area, le cerchi e con «Mostrami» apri l'impostazione descritta (AGG-002…005).
- **Aggiornamenti: Novità nella lingua scelta** — Cambiando lingua l'elenco delle novità cambia subito, e `/changelog full` mostra lo storico anche senza novità (AGG-004).
- **Chat: Percorso nel browser** — In chat vedi l’ultima schermata acquisita dall’agente. «Apri percorso» mostra il turno completo, con errori e schermate accanto ai passi corrispondenti o a parte se manca un collegamento certo. Nei riepiloghi Studio maschera i valori riconosciuti come sensibili, non il codice grezzo (BRW-006…008, 011, 012).
- **Chat: Segnala e ripeti** — Da uno screenshot del browser puoi segnare il punto da correggere e mandarlo all'agente, oppure preparare la richiesta di rifare la stessa prova. Niente parte finché non invii (BRW-009, BRW-010).
- **Companion: Task in un progetto chiuso** — Puoi salvare un task anche in un progetto chiuso: sceglilo con `#`, lo ritrovi in coda quando lo apri (CPN-002). <!-- mostra: settings/companion -->
- **Companion: Menzioni e immagini** — I composer usano la stessa ricerca `@` della chat e mettono le immagini nel punto in cui scrivi. Puoi allegare screenshot anche alle risposte e ingrandire le immagini delle domande (CPN-006). <!-- mostra: settings/companion -->
- **Notifiche: Silenzia un progetto** — «Silenzia questo progetto», dal pannello della sua scheda, ferma le notifiche finché non lo riattivi. Domande ed esiti restano visibili e contati (CPN-005).
- **Editor: Trova usi** — Dal menu dell'editor o con Shift+F12 l'albero mostra dove compare un nome nel progetto, per cartella e file. Un clic apre il punto, un altro ti riporta indietro (EDC-004).
- **Editor: Chiedi all'agente** — Dal menu dell'editor passi al composer con il codice selezionato già allegato (EDC-003).
- **Chat: Nomi da ricontrollare** — «Controlla» segnala anche le funzioni nuove di cui non trova usi e i nomi tolti ma ancora citati nel codice, senza usare un modello (EDC-005).
- **Chat: Controlla la risposta** — «Controlla» sotto una risposta confronta i punti che avevi chiesto con quanto è stato fatto e distingue ciò che ha una prova da ciò che è solo dichiarato. Un clic porta alla frase, al file o al comando. Usa un modello economico solo quando lo premi (CRI-001…006).
- **Chat: Prove e attività in sospeso** — Leggere un file non basta per segnare il lavoro come eseguito. La lista include anche le attività rimaste aperte nei turni precedenti (CRI-002, CRI-003, CRI-005).
- **Chat: Lista di lavoro** — A fine turno vedi le voci rimaste aperte e quelle tolte senza essere completate (CRI-005).
- **Progetti: Memoria del progetto** — La ricerca del diario copre anche decisioni e requisiti, riconosce i nomi precedenti e segnala le scelte superate, da riesaminare o valide solo in certi casi. Gli agenti la consultano prima di riproporre una scelta (DEC-001…004).
- **Agenti: Conduci da Hermes** — Avvia un lavoro da Hermes, o da un altro agente MCP, e resta lì: le domande di omp te le gira lui e riporta la tua risposta. In Studio la chat resta visibile con «Controllata da…»; un clic ti dà il controllo, e puoi restituirlo chiedendo all'agente di riprendere. L'agente vede anche i lavori avviati da te. Serve il nuovo permesso «Condurre le conversazioni» (R-AGA-25…29). <!-- mostra: settings/agentAccess -->
- **Agenti: Lavori che restano** — I lavori degli agenti conservano esito, anteprime e file dopo un riavvio e compaiono in un elenco da cui aprire la conversazione. L'agente può scegliere il ruolo del modello, leggere le quote e distinguere progetti con lo stesso nome. La configurazione per collegarlo è pronta da copiare (R-AGA-30…36). <!-- mostra: settings/agentAccess -->
- **Agenti: Ragionamento dei subagenti** — Con omp 19.8.7 o successivo puoi consentire ai subagenti di superare il livello di ragionamento dell’agente principale, entro il massimo configurato (OMP-05, SUB-009). <!-- mostra: settings/models/roles -->
- **Composer: Dettatura** — Nelle chat locali puoi dettare una bozza, vedere il livello del microfono e scartare la registrazione senza inviare il testo. Cambiare o chiudere la chat ferma il microfono (OMP-06).
- **Chat: Passaggio di consegne** — Puoi salvare un riepilogo locale senza chiamare il modello né compattare la chat (OMP-07).
- **Macchine: Lavoro attivo sul ramo** — Segui il lavoro già attivo sul ramo e scegli quale proseguire se due avvii entrano in conflitto. Se manca la conferma di un messaggio, verifica l’esito o recupera la bozza entro 24 ore senza reinviarlo automaticamente (R-MI-94–95).
- **Macchine: Conflitto fra lavori** — Se chiudi l'avviso senza scegliere, ricompare quando un avvio viene fermato (R-MI-94).
- **Macchine: Vista fissa e vassoio** — Fissa la colonna locale mentre arrivano anteprime, confronta file tra copie senza sincronizzarli e passa file, testo o foto nel vassoio temporaneo (25 MB, 30 minuti) (R-MI-96–98).
- **Macchine: Lavoro su un altro computer** — Studio mostra il ramo occupato mentre il lavoro è in corso sull’altro computer. Un invio non partito non lo blocca. Il confronto tra copie legge solo i file del progetto e segnala le modifiche non salvate (R-MI-94, R-MI-96, R-MI-97).
- **Remote: QR, avvisi e cattura** — Apri un messaggio sul telefono abbinato con un QR monouso, ricevi avvisi discreti e autorizza per singolo telefono una cattura della sola finestra di Studio su macOS e Windows (R-REM-37–39). <!-- mostra: settings/devices -->
- **Macchine: Diagnosi e cartelle spostate** — Confronta strumenti e versioni senza cambiare postazione. Ricollega una cartella spostata scegliendo tessera, storico e coda, con anteprima e possibilità di annullare (R-MI-99–100). <!-- mostra: settings/devices -->
- **Domande: Carte e riga rapida** — Rispondi una domanda alla volta o espandi tutto, usa la riga rapida per Sì/No e vota le idee con carte scorrevoli. Puoi correggere le scelte dal riepilogo, allegare note e foto o chiedere un chiarimento senza dare il consenso. Scegli con i tasti 1–9 indicati su ogni opzione; passando da una domanda all’altra quella attiva resta al centro. I consigli non sono preselezionati e l’invio resta esplicito (ASK-015–031).
- **Domande: Invio e chiarimenti** — Invio sceglie Sì o No se il pulsante ha il focus e passa avanti dai campi di testo. Una richiesta di chiarimento resta distinta da una risposta (ASK-017, ASK-019, ASK-028).

- **Git: Git e storico** — Git e storico riunisce lavori, sessioni e commit con ricerca comune, mostra i cambi di ramo e lascia Pull e Push a portata di mano. Coda si apre direttamente; Regole e skill e Progetto e diario sono nel menu `…` (RAM-023, RAM-024, RAM-027).
- **Git: GitHub Actions** — Segui GitHub Actions fino al job e al passaggio fallito. Scegli per progetto quali workflow ed esiti notificare, anche su Companion e Remote. Per OMP Studio sono attivi gli avvisi di successo ed errore (RAM-025). <!-- mostra: settings/github -->
- **Chat: Riprendi la sessione interrotta** — Nella chat vuota riprendi con un clic l’ultima sessione interrotta, prima dei task in coda, senza reinviare la richiesta (RAM-026).
- **Remote: Salva in coda** — Studio Remote: salvare in coda è rapido. In Nuovo lavoro «Metti in coda» salva con un tocco (la programmazione è nella freccia accanto) e chiede sempre il progetto; dalla chat «+» → «Salva come lavoro», o Invio tenuto premuto, porta testo, immagini, ruolo e modello in coda senza inviarli. «Annulla» toglie il lavoro e restituisce la bozza (R-REM-35, R-REM-36).
- **Remote: Lavori con foto** — «Salva come lavoro» con foto funziona anche con due computer collegati, gli elenchi mostrano tutti i progetti e puoi annullare una richiesta differita. Un'anteprima del link QR non lo consuma più (R-REM-17, R-REM-20, R-REM-35…37).
- **Laboratorio: Brief dalla chat principale** — Mentre l'agente del Laboratorio aspetta il brief, puoi rivederlo, approvarlo conservando la cronologia oppure con compattazione, chiedere modifiche o chiuderlo direttamente dalla chat principale. L'agente Lab riparte dalla scelta fatta, senza cambiare chat né approvazioni automatiche (R-LAB-09).
- **Macchine: Sessione in corso altrove** — All'avvio Studio segnala e apre la sessione in corso su un'altra macchina per il progetto ripristinato, anche se il collegamento arriva dopo (R-MI-91).
- **Coda: Unisci in un incarico** — «Unisci in un incarico» chiude il prompt chiedendo all'agente di eliminare dalla coda i task originali a fine lavoro, o appena ne ha raccolto le informazioni. Un interruttore nell'editor toglie o rimette la richiesta, che resta anche dopo «Unisci con…» (CMP-075).
- **Composer: Task salvati nella chat vuota** — Nella chat vuota il composer completo propone i task salvati del progetto: modello sulla riga, programmazione rapida annullabile, avvio con conferma e bacheca per argomento. Puoi selezionare più task per citarli, discuterli o prepararne uno unico con un modello economico, senza eseguirlo e lasciando in coda gli originali (CMP-062…066).
- **Composer: Allegati nel testo** — Composer rinnovato: allegati e immagini diventano badge nel punto del testo, con riferimenti per nome o ordinale («la seconda foto»), posti tratteggiati da riempire, citazioni brevi in linea e lunghe a blocco ripiegabile, raccolta degli allegati con rinomina, sostituzione e annulla (CMP-015…016, CMP-028…037).
- **Composer: Palette @ unificata** — Palette `@` unificata per file, cartelle, rami, commit, task, anteprime, messaggi e simboli, con riferimenti `@ref:` validi anche via MCP (CMP-038, CMP-039).
- **Composer: Menu Chat** — Menu «Chat» nel composer con Prepara task, Anteprima della richiesta e Migliora; quando la barra è più stretta di 960 px le modalità vi confluiscono, mentre ruolo, modello e ragionamento restano visibili (CMP-004, CMP-055).
- **Composer: Prepara task** — «Prepara task» apre il task sopra la chat senza metterlo in coda: si salva o si avvia solo con un gesto esplicito, e «Torna alla chat» riporta testo e allegati (CMP-003, CMP-019).
- **Composer: Assistente della richiesta** — Assistente della richiesta facoltativo: comandi dettati («salva come task», «programma al reset», modello, ragionamento, ramo), classificazione dei messaggi lunghi e riscrittura a tre livelli con confronto; il doppio Invio manda il testo così com'è e la modalità di riscrittura «Sempre» include anche i messaggi brevi (CMP-008, CMP-017…027, CMP-051…058). <!-- mostra: settings/assistant -->
- **Composer: Assistente mentre scrivi** — Testo e barra restano fermi mentre l’assistente lavora. Il passaggio dalla chat vuota alla conversazione o alla bacheca è animato.
- **Progetti: Assistente nel menu della scheda** — Il clic destro sulla scheda e il menu con i tre puntini offrono le stesse opzioni. Puoi personalizzare la modalità dell’assistente per il progetto o ripristinare quella globale (TPR-043–046, CMP-054).
- **Composer: Bozze per progetto** — Bozze dei primi messaggi conservate per progetto e riapribili dall'elenco (CMP-010…014).
- **Composer: Editor foto** — Editor foto nella colonna: punti numerati, aree, frecce, note, ritaglio e censura definitiva, con richiami `@foto[nome#n]` nel testo (CMP-045…048). <!-- immagine: assets/novita/foto.webp -->
- **Composer: Foto modificate** — Una foto modificata nell'editor resta entro il limite d'invio, le note arrivano all'agente anche come testo e i numeri già citati non passano a un altro punto (CMP-047, CMP-048).
- **Composer: Cattura dello schermo** — Cattura Studio, un’area o una finestra dal composer o con una scorciatoia globale configurabile. L’immagine arriva nella chat visibile anche se cambi ramo o progetto. Su Mac trovi le indicazioni per attivare il permesso; su Windows la cattura di una finestra esclude le altre e occupa meno spazio (CMP-049). <!-- mostra: settings/capture -->
- **Chat: Tacche e riferimenti** — La richiesta resta in alto a destra mentre leggi la risposta. Sulla barra di scorrimento le tacche mostrano un’anteprima e portano al messaggio. Apri file, righe, anteprime, commit e impostazioni dai riferimenti cliccabili. «Cita» e «Copia» restano disponibili mentre arriva il testo (CMP-040…044).
- **Chat: Richiesta fissata in alto** — La richiesta fissata lascia visibili le prime righe della risposta. Il testo è allineato al composer.
- **Modelli: Modelli gratuiti** — Dal setup o da Impostazioni → Modelli → Gratuiti attivi il ruolo `free`. Studio cerca modelli gratuiti su OpenRouter, Kilo, OpenCode Go, FreeAI, Requesty e altri provider, ne mostra limiti, privacy e disponibilità geografica e li prova con una chiamata a uno strumento. Puoi usarli per l’agente `free`, per singoli subagenti come `scout` e `sonic` o per le automazioni e i lavori in background (`free-auto`, con ripiego su `tiny`). La catena `modelRoles.free` non richiede un proxy. Studio esclude i modelli non più gratuiti o disponibili e dà la precedenza agli altri in caso di errori o quota esaurita (FREE-001…032). <!-- mostra: settings/models/free -->
- **Modelli: Testi e salvataggio dei gratuiti** — Il passo «Modelli gratuiti» del setup e le preferenze di sincronizzazione mostrano i testi in italiano e inglese; le modifiche al pool vengono salvate nell'ordine in cui le fai (FREE-031, FREE-032).
- **Modelli: Gratuiti davvero** — Le prove che poi fatturano a consumo restano fuori dal gruppo gratuito e un progetto escluso non usa mai modelli gratuiti, nemmeno per titoli e suggerimenti. Un provider appena collegato si prova subito e non sparisce al salvataggio successivo (FREE-002, FREE-004, FREE-012, FREE-023).
- **Modelli: Elenco dei gratuiti da GitHub** — L'elenco dei provider gratuiti si aggiorna dal repository di Studio; senza rete resta quello incluso nell'app (FREE-030).
- **Git: Barra dei rami** — La barra mostra i rami Git, anche quelli senza cartella. Un clic apre il ramo nella copia principale se è sicuro farlo; altrimenti Studio lo apre in una cartella separata (worktree) e propone «Porta nella copia principale». Con «+N» cerchi tra rami locali, remoti e degli altri computer (RAM-001, RAM-004, RAM-005, RAM-017). <!-- immagine: assets/novita/rami.webp -->
- **Git: Rinomina con doppio clic** — Fai doppio clic per rinominare un ramo senza aprirlo né creare un worktree (RAM-004, RAM-006).
- **Git: Colonna del ramo attivo** — La colonna Git è dedicata al ramo attivo: un'azione principale che segue lo stato (risolvi conflitti, commit, pubblica ramo, pull/push, crea PR, merge), commit con messaggio proposto dall'AI e file escludibili, scelta tra rebase e merge quando il ramo diverge, operazioni in corso con «Continua» e «Annulla» (RAM-009…012).
- **Git: Pull request** — Su GitHub crei una PR con titolo e descrizione proposti dall’IA, anche dopo averne chiusa un’altra o con una base remota come `origin/main`. Studio distingue i rami omonimi dei fork e mostra controlli, revisioni e coda di merge. Su GitLab, Bitbucket, Azure DevOps e Gitea apre la pagina di creazione. Puoi anche integrare il ramo in locale senza passare alla base. Dopo il merge scegli se eliminarlo (RAM-013…015).
- **Git: Confronto con la base** — La colonna Git confronta il ramo con la base scelta, inclusi file nuovi, eliminati, rinominati e modifiche non committate. L'albero File resta dedicato alla navigazione (RAM-007, RAM-008, RAM-019).
- **Agenti: Un ramo a un agente** — `corsia_avvia` può affidare un ramo esistente a un agente separato, anche senza GitHub. Un cambio di ramo nella stessa cartella mantiene la chat e sposta l'indicatore di attività sul ramo effettivo (RAM-018, RAM-020, RAM-021).

### Changed

- **Design: Una versione per richiesta** — L'elenco delle versioni è un menu con titolo e tavole cambiate, non più una colonna con ogni salvataggio dell'agente. Vale anche per i design già fatti (SD-017).
- **Design: Tavole in griglia** — Le tavole si vedono tutte insieme, con chiaro, scuro e varianti vicini. Un clic ne apre una a dimensione leggibile e vedi subito se si può provare (SD-018).
- **Design: La tua prova resta ferma** — Se arriva una versione nuova, quella che stai provando non si ricarica: la apri quando vuoi o la metti accanto (SD-020).
- **Design: Prima scelta per le anteprime** — L'agente usa Studio Design per mockup, prototipi e anteprime, seguendo `DESIGN.md` e `PRODUCT.md` correnti o lo stile reale del progetto. `studio_preview` resta disponibile come alternativa. Studio non crea più `.omp/preview.md` (SD-022, SD-024).
- **Chat: Nuova grafica** — Meno riquadri e più carattere: ogni turno si apre con l'ora e una linea che si consuma, il lavoro finito si ripiega in «Ha lavorato per…» e un'onda di caratteri indica quello in corso. Passaggi, testo in arrivo e chiusure sono animati (GRA-001…005, GRA-013).
- **Chat: Card e targhette uniformi** — Codice, modifiche, tabelle, diagrammi, immagini e piani hanno la stessa card; file, commit e task citati la stessa targhetta neutra (GRA-015, GRA-016).
- **Composer: Contesto sul bordo** — Il bordo superiore indica la percentuale di contesto usata. Un clic apre i dettagli. I controlli sono testuali e il bordo tratteggiato indica il Piano (GRA-006…009).
- **Composer: Subagenti in una riga** — Un segno per subagente dice chi lavora, aspetta, ha finito o è fallito. Il vassoio si chiude a fine turno e resta aperto se un subagente è fallito (GRA-010, GRA-014). <!-- immagine: assets/novita/subagenti.webp -->
- **Progetti: Barra più sobria** — Il progetto attivo è una targhetta nella sua tinta, gli altri sono senza bordi. La quota mostra logo del provider, misura e percentuale (GRA-018, GRA-019).
- **Impostazioni: Controlli rinnovati** — Pulsanti, interruttori, scelte, avvisi e coda hanno lo stesso stile in tutta l'app; senza progetti aperti trovi il π di pietra (GRA-011, GRA-020).
- **Modelli: Comandi di omp 19.8.14** — Impostazioni › Comandi e il menu `/` descrivono `/dose`, che regola i neuroni dei modelli compatibili, e `/text-tools`, con l'avviso sul rischio che comporta.
- **Editor: Anteprime e design come schede** — Anteprime, design e diagrammi si aprono come schede accanto ai file: la barra resta sempre, passi dall'uno all'altro senza perdere bozza, stato della demo o zoom, e chiudendo una scheda vai alla vicina (ANT-018…021, SD-016).
- **Aggiornamenti: Numero delle Nightly** — Dopo la 2.0.0 le Nightly ripartono da 2.1.0.1, poi 2.1.0.2 e così via (AGG-009).
- **Agenti: Verifiche finali** — Nelle nuove sessioni Studio chiede all’agente di ripetere la verifica finale solo se fallisce o se il codice cambia ancora, e di approfondire per le modifiche a rischio.
- **Agenti: Modifiche dei subagenti** — Con omp 19.8.7 le modifiche dei subagenti compaiono subito, senza aspettare la fine del turno (OMP-01).
- **Modelli: Ruoli** — Distingui ruoli globali, scelte di progetto e preset delle nuove chat. Se i ruoli sono salvati nella sessione, Studio non sovrascrive il profilo globale (OMP-02). <!-- mostra: settings/models/roles -->
- **Chat: Cicli, obiettivi e Piano** — Riprendi un ciclo nativo indicando il testo da ripetere, cambia il budget con `/goal budget` e usa `/plan on` o `/plan off` senza invertire per errore lo stato del Piano (OMP-03).
- **Modelli: Fast** — Il comando distingue la preferenza dalla velocità effettiva e spiega quando non puoi cambiarla (OMP-04).
- **Remote: Grafica del nuovo Studio** — Studio Remote condivide colori, tipografia e animazioni con il desktop. Sul telefono puoi inviare o fermare il turno dallo stesso pulsante. Sotto i 480 px scegli ruolo e modello da pannelli che si aprono dal basso; mentre scrivi vedi lo stato del turno e i subagenti. Il composer e le domande usano testo da 16 px, i progetti da 17 px e i comandi hanno un’area di almeno 44 px (R-REM-26, R-REM-28…34). <!-- immagine: assets/novita/remote.webp -->
- **Remote: Composer sul telefono** — Studio Remote su telefono: campo a pillola allineato al tasto Invio, composer sopra la tastiera e più spazio per leggere la chat mentre scrivi (R-REM-04, R-REM-29).
- **Coda: Ordine e programmazione** — La coda misura prima i task vicini alla vista. Il trascinamento indica la destinazione e salva l’ordine solo al rilascio; Esc annulla. Puoi annullare anche un cambio di programmazione dalla riga (PERF-018, PERF-019).
- **Remote: Anteprime dalla chat** — In Studio Remote puoi aprire un’anteprima dalla chat senza che il browser blocchi il passaggio alla nuova schermata (R-REM-07).
- **Editor: Salvataggio visibile** — Comandi, menu e selezioni rispondono con un ritmo comune. Nelle schede dell’editor vedi il salvataggio in corso e la conferma; quando salti a una riga, questa si evidenzia per un istante (PERF-018).
- **Prestazioni: Cambio di ramo più rapido** — Quando cambi ramo mentre gli agenti lavorano, vedi prima la chat, poi l’albero e i file aperti. Studio riusa l’editor invece di ricrearlo (PERF-020).
- **Prestazioni: Agenti in sottofondo più leggeri** — Le chat che non stai guardando continuano a lavorare con meno lavoro per il processore, come la chat visibile. Quando ci torni trovi già tutto il testo (PERF-020).
- **Prestazioni: Avvio e letture Git** — All'avvio Studio carica solo ciò che serve e prepara il resto dopo. Lo stato Git si legge una volta sola per cambiamento, anche con molti rami aperti, e senza automazioni attive il motore delle automazioni sospende i controlli periodici (PERF-020).
- **Prestazioni: Scrittura più fluida** — L’editor evita di ricopiare il file a ogni battuta e le domande con allegati sincronizzano le modifiche ravvicinate insieme, senza aspettare per mostrare ciò che scrivi (PERF-019).
- **Remote: Focus nelle anteprime** — Sul telefono l’anteprima trattiene il focus finché è aperta e lo restituisce alla chiusura. Companion e Laboratorio sospendono le misure delle viste nascoste (PERF-018, PERF-019).
- **Domande: Domanda al posto del composer** — La domanda dell'agente prende il posto del composer nello stesso riquadro, e obiettivo, todo, subagenti e coda vivono nel bordo superiore del composer invece che in una barra separata; niente più contatori a zero.
- **Impostazioni: Ordine delle colonne** — Nuovo ordine predefinito delle colonne: File, Agente, Editor (CMP-009).
- **Agenti: Avvio simultaneo** — Puoi avviare un terzo agente senza conferma. Studio non mette più in coda i lavori in base al numero di agenti attivi (RAM-002).
- **Prestazioni: Passaggio rapido fra progetti** — Scorrendo i progetti con Ctrl+Tab, Ctrl+Maiusc+Tab o il salto per numero tenendo premuto il modificatore, tessere e chat seguono ogni passo, mentre albero dei file, editor, anteprime del Laboratorio e letture Git partono solo per il progetto su cui ti fermi, al rilascio del tasto o dopo una pausa di 350 ms. I progetti attraversati non preparano più nulla e nel frattempo albero ed editor mostrano righe neutre, mai il contenuto di un altro progetto (PERF-017).
- **Composer: Comandi di omp 19.7** — Catalogo comandi allineato a omp 19.7: `/modelpreset` spiega che il preset vale per le nuove sessioni e aggiunge `clear`.
- **Composer: /reload di omp** — Con omp 19.7.1 il catalogo propone `/reload` per aggiornare il contesto, anche per i subagenti (`tree`) o conservando la cache (`keep`), al posto di `/refresh` e `/reload-plugins`.
- **Laboratorio: Modifiche consentite dal piano** — Il controllo dei file modificabili in Piano e Laboratorio riconosce il nuovo formato di `edit` e le modifiche di `apply_patch` racchiuse in `<<EOF`.
- **Git: Nomi dei rami** — La barra mostra i nomi dei rami senza badge ridondanti. Rinominare una scheda rinomina il ramo; chiuderla non elimina il lavoro (RAM-003, RAM-006, RAM-019, RAM-020).
- **Git: Riepilogo di progetto** — La vista Git del riepilogo di progetto mostra solo lo stato e rimanda alla colonna Git.
- **Composer: Controlli che non si spostano** — Pulizia di design della chat: cambiare livello di ragionamento o ruolo non sposta più gli altri controlli, nelle colonne strette puoi leggere il ruolo passando sull’icona e il suo menu mostra per intero modello e ragionamento. Il popover del ragionamento è più compatto (CMP-067, CMP-068).
- **Chat: Rotaia trascinabile** — Nella conversazione la scrollbar lascia il posto alla rotaia delle tacche, che ora ha anche un cursore da trascinare: il clic sulla rotaia salta in quel punto e la colonna non cambia più larghezza (CMP-073).
- **Chat: Tacche all’apertura** — Le tacche si aggiornano quando apri la sessione o invii un messaggio, senza interrompere la conversazione (CMP-073).
- **Composer: Badge a misura di testo** — I badge di allegati, file e citazioni nel composer sono grandi quanto il testo e le righe si adattano con un'animazione invece di scattare (CMP-069).
- **Composer: Bordo superiore stabile** — Il bordo superiore del composer resta su una riga durante il turno; lo stato dell'agente è un'etichetta distinta dai pulsanti, e tutte le strisce sopra il composer hanno la stessa forma ed entrano con la stessa animazione (CMP-070).
- **Chat: Schede uniformi** — Le schede in chat (domande, piano, obiettivo, compattazione, spostamento) condividono titolo, pulsanti, badge e anello di focus; i testi tagliati mostrano il contenuto completo al passaggio e i pulsanti solo icona hanno un suggerimento.
- **Chat: Compattazione da tastiera** — La scelta della compattazione si usa tutta da tastiera: Invio conferma la scelta selezionata, frecce e 1/2/3 la cambiano; nelle colonne strette le opzioni si dispongono in colonna (CMP-072).
- **Domande: Note e immagini** — La nota del modulo di domanda e l'allegato immagine stanno su una riga discreta, raggiungibile da tastiera (CMP-074).
- **Macchine: Nightly che non resta ferma** — Se l'altro computer non è disponibile per la build, dopo 10 secondi senza risposta la sua parte passa al cloud: il conto alla rovescia è nel pulsante. Puoi ancora attendere, pubblicare solo il tuo sistema o annullare (R-MI-37).
- **Macchine: Avviso di copie divergenti** — Durante la sincronizzazione automatica o mentre una sessione lavora, Studio non segnala divergenze temporanee. All’apertura di una nuova sessione indica anche le modifiche non committate (R-MI-93).
- **Chat: Scorciatoie su macOS** — Su macOS le scorciatoie mostrate in chat usano ⌘ e ⌥ come il resto dell'app.

### Removed

- **Aggiornamenti: Via le conferme separate** — Le domande per aggiornare omp o Studio su un altro computer, la finestra di aggiornamento di omp e quella delle sue novità: ora è tutto nella finestra degli aggiornamenti (AGG-001, AGG-007).
- **Git: Via «Apri branch»** — L’elenco dei rami sostituisce «+ → Apri branch». Usa «+N» per cercare un ramo (RAM-005).
- **Git: Via l'archiviazione automatica** — Dopo l’integrazione di un ramo adottato, Studio ti chiede se eliminarlo invece di archiviarlo automaticamente (RAM-015).
- **Chat: Via il pannello Browser** — Il vecchio pannello Browser e le sue origini autorizzate nelle Impostazioni richiedevano un motore non disponibile in omp. Ora segui i passi e le schermate dell’agente in chat (BRW-006…008).

### Fixed

- **Laboratorio: Anteprima dei prototipi** — Riaprendo un prototipo, Studio può di nuovo compilarlo e mostrarne l’anteprima senza fermarsi all’avvio del compilatore.
- **Git: I file modificati in un ramo non spariscono** — Chiudendo un ramo aperto in una cartella a parte, i file locali copiati lì e poi modificati vengono elencati e si eliminano solo se confermi. Lo stesso vale rifiutando il lavoro dalla revisione (RAM-015, RAM-016).
- **Coda: Un file illeggibile non svuota la coda** — Se `.omp/tasks.json` è danneggiato, Studio non lo sovrascrive più con una coda vuota.
- **Macchine: Allineamento sicuro con Git vecchi** — Con Git 2.38 e 2.39 l'allineamento delle copie non perde più modifiche in silenzio: se serve Git 2.40 o successivo, Studio lo segnala (R-MI-71).
- **Agenti: Documenti scelti per il diario** — Se associ al diario un documento esistente, annotarlo non include in un commit le tue modifiche in sospeso (R-MI-46).
- **Agenti: File riservati protetti** — In sola lettura un agente non può più leggere `.env` e chiavi aggiungendo un selettore al percorso, e nel Laboratorio non può elencare cartelle fuori dal prototipo.
- **Laboratorio: Date e anteprime** — I prototipi creati a fine febbraio hanno la data giusta. Se l'anteprima non parte vedi l'errore invece di un caricamento infinito.
- **Chat: Messaggi scritti durante l'avvio** — Se l'avvio fallisce, i messaggi già scritti partono lo stesso o tornano nel composer invece di sparire. Un cambio di modello non riuscito ora si vede.
- **Agenti: Automazioni più affidabili** — Risposte e nuovi tentativi non vengono più rifiutati, l'attesa della tua risposta segue la durata impostata e un comando con processi staccati non resta appeso. Nella procedura guidata i filtri si tolgono davvero e nome e azione sono obbligatori.
- **Modelli: Quote** — GitHub Copilot senza dati di consumo non risulta più disponibile per le automazioni, e dopo un riscatto vedi subito il credito aggiornato.
- **Macchine: Stato giusto per ogni copia** — Due copie con lo stesso percorso su computer diversi non mostrano più lo stato Git una dell'altra, e le copie spente non fanno più scattare avvisi di divergenza (R-MI-45, R-MI-74).
- **Macchine: Avvisi corretti nei dispositivi** — «Chiave sparita» compare solo quando la chiave manca davvero, un telefono scollegato non risulta più in linea e «Salva» in Avanzate salva anche il server (R-MI-43, R-MI-56).
- **Remote: Quote e domande** — La barra delle quote gestisce due account dello stesso provider. Un’opzione consigliata non è preselezionata e la risposta richiede sempre un invio esplicito.
- **Git: File rinominati e nomi accentati** — Commit e revisioni mostrano le righe cambiate anche per i file rinominati e aprono i file con lettere accentate.
- **Composer: Livello di ragionamento leggibile** — Il livello di ragionamento si legge per intero senza scorrere. Se manca spazio, le azioni secondarie passano nel menu «Chat» e la barra può disporsi su due righe (CMP-079).
- **Chat: Resta in fondo cambiando ramo** — Tornando a una chat con l'agente al lavoro resti sull'ultimo messaggio, senza ritrovarti più in alto con «Nuovi messaggi» (PERF-020).
- **Editor: Salvataggio dopo un cambio di ramo** — Dopo il passaggio a un altro ramo dello stesso progetto, «Salva» e «Salva tutto» agiscono sempre sui file del ramo mostrato (PERF-020).
- **Chat: «Altro» si scrive cliccando ovunque** — Nelle domande dell'agente, con «Altro» scelto, un clic in qualsiasi punto dell'opzione ti fa scrivere, e il riquadro di focus attorno al testo non c'è più. Nelle scelte multiple la togli dal segno di spunta (ASK-032).
- **Chat: Messaggi durante la compattazione** — L’indicatore resta visibile finché omp ha finito, senza falsi avvisi di sessione occupata. Puoi scrivere nel frattempo: il messaggio parte alla fine. Se cambi conversazione, i messaggi in attesa tornano nel composer invece di partire nella chat sbagliata. Con Stop annulli senza perdere il testo (CMP-076…078).
- **Chat: Esporta i diagrammi** — Su macOS «Esporta SVG» e «Esporta PNG» della Lavagna ora salvano davvero il file in Download e ne mostrano il nome (ANT-017).
- **Modelli: Limite esaurito riconosciuto** — Quando ChatGPT o un altro provider dice che hai raggiunto il limite d'uso o finito i crediti, la scheda lo scrive chiaramente e propone di aspettare il reset, invece di parlare di un generico errore del provider.
- **Agenti: Un subagente fermato non è un errore** — Se un subagente viene fermato su richiesta, la chat non lo mostra più come fallito (VSUB-011).
- **Modelli: Reset salvati** — Con omp 19.8.10 o successivo puoi riscattare un reset da Studio anche se l'account ne ha di tipi diversi: viene usato quello mostrato nella scheda.
- **Chat: A margine** — Con omp 19.8.11 le risposte non contengono più istruzioni per l'agente racchiuse tra tag `<inject>`.
- **Companion: Risposte già lette** — Una risposta letta in Studio non resta più in «Da leggere», senza dover premere «OK» (CPN-001).
- **Companion: Righe ferme** — Mentre il puntatore è sull'elenco le righe restano ferme: i nuovi arrivi si contano a parte e una domanda già chiusa si disattiva sul posto (CPN-003).
- **Notifiche: Domande già chiuse** — La notifica di una domanda sparisce appena la domanda è chiusa, anche se rispondi dal telefono, su macOS e Windows (CPN-004).
- **Editor: Menu in inglese** — In inglese il menu del tasto destro mostra «Undo», «Redo», «Cut» e «Save» invece di «Cancel» e di voci rimaste in italiano.
- **Editor: Posizione di lettura** — Quando l’agente modifica il file che stai leggendo e non hai modifiche locali, resti sulla stessa funzione invece che sullo stesso numero di riga, con un avviso dello spostamento. Annulla continua a funzionare (EDC-001, EDC-002).
- **Editor: Chiusura con modifiche** — Prima di chiudere una o più schede modificate puoi salvare, scartare o annullare. Se il salvataggio fallisce le schede restano aperte e le modifiche digitate durante una scrittura restano da salvare (EXT-014, EXT-015).
- **Editor: Chiusura con Ctrl+W** — Chiudere un file dell'editor con Ctrl+W non manda più in errore la schermata dell'editor quando resta aperta un'altra scheda.
- **Remote: Larghezza, menu e avvisi** — Studio Remote: rispondendo a una domanda o tornando da un'anteprima la chat non si allarga più (R-REM-27); l'avviso di lavoro salvato non resta più nascosto dietro la chat; i menu di ruolo, modello e domanda seguono la lingua della PWA; alcuni caratteri di Inter non vengono più bloccati.
- **Chat: Punti elenco** — Negli elenchi delle risposte il punto resta sulla prima riga anche quando la voce va a capo.
- **Agenti: Subagenti in background** — Il vassoio del composer mostra i subagenti avviati in background anche quando un'altra finestra collegata alla stessa sessione aveva spento gli aggiornamenti (CMP-071).
- **Composer: Campi del menu /loop** — Scrivendo nei campi del menu `/loop` il cursore non salta più nel prompt.
- **Chat: Righe degli strumenti** — Righe di strumenti e subagenti con durata, stato e pulsante Stop in posizioni fisse; un subagente annullato non appare più come fallito; durate e costi hanno lo stesso formato ovunque.
- **Composer: Menu tagliati** — Le palette `@`/`/`, «A margine» e i menu del loop non vengono più tagliati dai bordi della colonna e si ribaltano quando manca spazio.
- **Chat: Testi nella lingua giusta** — Testi rimasti in inglese o in italiano fissi nelle schede ora seguono la lingua dell'app.
- **Editor: File citati dall'agente** — Un clic sul badge di un file nella risposta dell’agente lo apre nell’editor invece di selezionare solo il badge. Anche i link del terminale e le menzioni `@file` nei task portano in primo piano la scheda del file. Su macOS puoi cliccare un badge nel testo selezionato senza che un trascinamento apra il file.
- **Composer: Avvisi in un solo blocco** — Gli avvisi sopra il composer non si impilano più come due linguette separate: il riscontro dell'altra macchina e la striscia delle copie formano un blocco solo. Il motivo della striscia (quale macchina, quanti file non committati) va a capo invece di essere tagliato, e i messaggi sulla coda dei task dicono cosa è successo («Coda dei task aggiornata su …»).
- **Chat: Chat lunghe** — Nelle chat lunghe le operazioni concluse si raccolgono in una riga. Dalle tacche raggiungi anche attività, codice e risposte alle domande e torni alla lettura senza che lo streaming ti trascini in fondo (CMP-059, PERF-011).
- **Domande: Domande già risposte** — Le domande già risposte si espandono con scelte, note e foto. Puoi citare un comando senza copiarne il log e selezionare il testo mentre arriva la risposta (CMP-007, CMP-040…044).
- **Composer: Foto nelle colonne strette** — In una colonna stretta le foto vanno a capo. La bolla della risposta sospesa ti riporta alla conversazione dal task (CMP-011, CMP-060…061).
- **Laboratorio: Ritorno alla chat principale** — Con un prototipo del Laboratorio attivo, la prima scheda della barra riporta sempre alla chat principale anche se i dati Git non sono ancora arrivati (RAM-022).
- **Agenti: Vassoio dei subagenti** — Il vassoio dei subagenti compare appena iniziano a lavorare, anche se la sottoscrizione iniziale scade con omp occupato o dopo un riallineamento della chat (VSUB-009).
- **Coda: Task stabili durante la sincronizzazione** — Descrivere un task e scegliere il modello non viene più interrotto dalla sincronizzazione con un'altra copia: il testo, la scelta e la schermata restano stabili; riletture e riepiloghi dell'host non perdono lavori appena creati né fanno risorgere rimossi (R-MI-92).
- **Macchine: Chat remota che si ricollega** — Se la chat remota mostra una sessione terminata ma la stessa corsia è attiva sull’altra macchina, Studio si ricollega e recupera i messaggi senza avviare un secondo agente (R-MI-07).
- **Git: Riepilogo del ramo attivo** — Il riepilogo Git segue il ramo attivo. Nel menu progetto la X chiude la corsia senza eliminare la cartella e «Revisiona e integra» resta un'azione separata (RAM-019, TPR-030a).
- **Git: Worktree senza doppioni** — Riapri i worktree esistenti senza duplicarli, anche con remoti diversi da `origin`. Sulle macchine abbinate aggiornate la chiusura e la riapertura restano salvate sulla macchina che ospita il progetto (RAM-020).
- **Git: Conferme per ramo** — Dopo più integrazioni ogni ramo ha la propria conferma. Un push non elimina rami remoti e una vecchia integrazione non autorizza a scartare nuovi commit (RAM-015, RAM-020).
- **Git: Elimina un ramo chiuso** — Puoi eliminare un ramo anche se la corsia è già chiusa ma la sua cartella è ancora presente. Studio controlla le modifiche locali e chiede conferma prima di eliminare file ignorati a rischio (RAM-015, RAM-016).
- **Git: Sempre il progetto aperto** — Le operazioni git agiscono sempre sul progetto aperto anche se Studio è stato avviato con `GIT_DIR` impostato, non restano appese a una richiesta di credenziali o a un hook bloccato e non integrano un ramo durante un rebase o un cherry-pick in corso (RAM-016).
- **Git: Upstream cancellato** — Un upstream cancellato sul remote compare come tale invece di «Aggiornato»; i progetti aperti in una sottocartella del repository mostrano lo stato dei file nel file tree.
- **Composer: Bozza conservata** — La chat conserva la bozza di testo passando al terminale e tornando alla GUI. Ctrl+Tab cambia progetto senza scegliere un suggerimento e la conferma di un carattere in composizione non invia il messaggio.
- **Editor: File del progetto lasciato** — Passando rapidamente fra progetti, l'editor non mostra più per un istante il file del progetto lasciato, e una lettura lenta di un progetto attraversato non sostituisce più il file del progetto su cui ti fermi (PERF-017).
- **Composer: Testo nella chat giusta** — Se stavi scrivendo in chat quando cambi progetto, il testo che scrivi subito dopo finisce nel composer della chat d'arrivo invece che nel filtro dei file (PERF-017).
- **Domande: Domanda dopo il ricollegamento** — Una domanda in corso torna utilizzabile dopo il ricollegamento e una risposta in ritardo non nasconde la domanda successiva (ASK-003, ASK-009, R-MI-07).
- **Macchine: Cambio di macchina** — Cambiando macchina, un’apertura in ritardo non ruba la selezione e una conferma scaduta non autorizza un nuovo avvio (R-MI-11, R-MI-21, R-MI-62).
- **Remote: Chat, rami e lavori** — Studio Remote separa l’apertura della chat da quella di rami e lavori, conta una sola volta i lavori replicati e distingue le copie offline (R-REM-03, R-REM-17, R-REM-18, R-REM-19).
- **Remote: Bozze e riconnessione** — Studio Remote conserva le bozze per macchina e ramo, riallinea la diretta allo storico e riprova le connessioni bloccate. Se il lavoro è già stato creato, riprovare l’avvio non ne crea un altro (R-REM-05, R-REM-09, R-REM-20, R-REM-22).
- **Agenti: Risposte lunghe ai client** — Hermes e gli altri client MCP ricevono risposte lunghe complete e distinguono le letture da riprovare dalle azioni con esito incerto. Ridurre i permessi ferma anche i comandi ancora in attesa (R-AGA-04, R-AGA-05, R-AGA-14).
- **Laboratorio: Modifiche dopo il brief** — Con omp 19.5 o successivo (dove le modifiche ai file usano il formato `@@:open`) il Laboratorio non blocca più ogni modifica dopo l'approvazione del brief, la modalità Piano lascia di nuovo modificare il file del piano con `edit`, la scheda di una modifica in corso mostra il file e l'avviso di fine turno riconosce i file delicati toccati.
- **Git: File locali al sicuro** — Eliminando una corsia, Studio elenca i file ignorati da Git che andrebbero persi e chiede conferma. «Merge in…» si ferma prima di sovrascrivere un file locale ignorato, come un `.env` (RAM-014, RAM-015, RAM-016).
- **Git: Finestre legate al progetto** — Le conferme di eliminazione e il nuovo ramo si chiudono se cambi progetto, così non agiscono su quello sbagliato. Se al ramo arrivano altri commit, Studio avvisa di nuovo prima di eliminarlo (RAM-015, RAM-017, RAM-020).
- **Git: Merge, push e conflitti** — Il merge si ferma se il ramo di destinazione è in rebase, Push aggiorna il ramo remoto collegato anche con un nome diverso e «Continua» riconosce i conflitti rimasti anche nei file grandi. Un'integrazione annullata non autorizza più a eliminare il ramo (RAM-014, RAM-016).
- **Git: Colonna Git dopo un cambio di ramo** — Diff, suggerimenti e testo della PR non restano più quelli del ramo precedente; il messaggio di commit che hai scritto invece resta. Togliere la spunta a un file rinominato lo esclude per intero (RAM-008, RAM-009).
- **Notifiche: Avvisi ripetuti e silenziati** — Dopo un'interruzione di rete GitHub Actions non rinotifica i lavori già conclusi. «Silenzia questo progetto» ferma anche gli avvisi in corso e su macOS le notifiche seguono «Segnale sonoro» (RAM-025, CPN-004, CPN-005).
- **Editor: Modifiche non salvate** — Una lettura lenta non sovrascrive più il file aperto, quello che scrivi mentre si carica un'altra scheda resta e chiudere un progetto con file non salvati chiede conferma (PERF-020, EXT-014).
- **Editor: Confronti e «Trova usi»** — I confronti si aggiornano quando il file cambia e non si riaprono da soli. «Trova usi» cerca anche in `packages/` e dice quando l'elenco è incompleto (EDC-004).
- **Composer: Testo scritto durante l'invio** — Se scrivi mentre un messaggio sta partendo, il testo nuovo resta e quello inviato sparisce, senza il rischio di mandarlo due volte. Una bozza ripresa non viene più cancellata da `/new` (CMP-010, CMP-026).
- **Composer: Allegati e riferimenti** — Rinominare, sostituire o recuperare un allegato aggiorna subito i badge nel testo. La palette `@` mostra commit, rami, simboli e punti della foto appena sono pronti; una selezione fissata resta finché non la togli o invii (CMP-028…030, CMP-038, CMP-048).
- **Chat: Comandi e riferimenti nelle risposte** — Un comando scritto tra apici inversi resta leggibile e copiabile, invece di diventare il nome di un file. Rileggendo una chat lunga dopo una compattazione non trovi più la pagina vuota (CMP-041, CMP-043).
- **Coda: Allegati e programmazione** — Un task preparato dalla chat conserva i documenti allegati; titoli e anteprime mostrano solo il tuo testo. Dopo aver ricollegato una cartella, un task riprogrammato parte davvero (CMP-065, CMP-066, R-MI-100).
- **Agenti: Automazioni disattivate** — Una regola disattivata o eliminata annulla tutto ciò che era in attesa. Se il modello non è disponibile l'esecuzione si ferma subito con il motivo, e un vincolo di ramo non passa se il ramo non è leggibile (AUT-022, AUT-046, AUT-068).
- **Agenti: Controllo da Hermes** — Se togli a un client un permesso o un progetto, la conversazione torna subito a te con i suoi avvisi. Un client può autorizzare l’accesso ai file solo per i lavori che ha avviato, e un Piano da approvare ti viene sempre segnalato (R-AGA-04, R-AGA-25, R-AGA-26).
- **Git: Commit di fine turno** — Nei progetti presenti su più computer, se la cartella è occupata mentre parte un altro turno, il lavoro del turno prima non resta più fuori dal commit (R-MI-73).
- **Git: Corsie e pulizia** — Una pulizia non riuscita dice il motivo e la corsia resta da rivedere, invece di restare «in integrazione». «Porta nella copia principale» funziona anche sui progetti remoti e ignora le corsie già archiviate (RAM-015, RAM-020).
- **Git: Processi ancora aperti** — Studio non elimina la cartella di una corsia finché un suo processo è ancora in chiusura, nemmeno al secondo tentativo (RAM-016).
- **Coda: Task salvati insieme** — Un task salvato dal Companion mentre Studio aggiorna la coda non cancella più le modifiche dell'altra finestra (R-MI-15).
- **Companion: Risposte per corsia** — Le bozze di risposta non passano più tra due corsie dello stesso progetto.
- **Chat: Piccole correzioni** — L'anteprima di una domanda non resta bloccata dopo un errore, i titoli dentro un blocco di codice non diventano sezioni del piano e il cambio di sessione toglie le voci delle estensioni precedenti.
- **Macchine: Percorsi e attese** — Aprendo un progetto da un altro computer vedi attesa ed errori nello sfogliatore, e «Questo computer» non apre più un percorso dell'altra macchina (COM-013).
- **Modelli: Bozze e selettori** — Le modifiche non salvate alle impostazioni dei modelli restano quando applichi le correzioni o il file cambia altrove. Un provider eliminato sparisce subito dai selettori.
- **Modelli: Collegamento dei provider** — Il setup mostra il codice del dispositivo e «Riapri il browser» anche per gli altri provider, e «Consigliato» applica al ruolo piano anche il ragionamento proposto (SET-011).
- **Editor: Percorsi con # e parentesi** — I collegamenti dal terminale aprono anche file con `#` nel nome e vanno alla riga nei formati `file(42)` e `#L12-L15`.
- **Editor: Albero dei file** — Un errore di aggiornamento è visibile con «Riprova», e i risultati di una ricerca annullata non ricompaiono.
- **Agenti: Automazioni** — Il primo commit di un repository vuoto attiva la regola, e un errore di controllo già risolto non resta in vista.
- **Remote: Fogli e azioni** — Esc chiude un foglio alla volta, lo storico riprova le macchine che non hanno risposto e un comando interrotto dalla rete non resta in attesa.
## [1.11.0] - 2026-12-12

### Added
- Riprendendo una sessione dallo storico si riaprono i file e l'anteprima che erano aperti quando l'hai lasciata, accanto ai tab già aperti (nessuno viene chiuso; si chiude solo un'anteprima, non il browser interno o un diagramma). I tab che erano già aperti entrano nel ricordo della sessione ripresa solo quando li usi, così riprendere più volte non accumula i tab delle altre sessioni. Una sessione ripresa in un'altra corsia o su un'altra macchina non riapre file. Il ricordo resta su questo computer, per le 200 sessioni usate più di recente. (RSE-001…RSE-007)
- Impostazioni → Accesso agenti permette a un agente locale (per primo Hermes; è incluso un adapter MCP) di accodare lavori nei progetti scelti, avviarli (nella Principale del progetto se è libera, altrimenti in un worktree nuovo), seguirne stato, domande e risultato e ricevere lo snapshot PNG delle anteprime (l'HTML statico solo se lo chiede), che può anche aprire nel viewer di Studio. È spento di fabbrica, passa da un socket locale accessibile solo al tuo utente, ogni client ha permessi, progetti e credenziale revocabile propri (token a 256 bit); le conferme e le domande restano a te in Studio. Spegnere l'accesso o revocare un client ferma anche le richieste già in corso: Studio non avvia, non accoda e non apre più nulla per loro. Solo macOS e Linux. (R-AGA-01…R-AGA-11, R-AGA-13…R-AGA-19, R-AGA-24)
- In Accesso agenti ogni client può avere «Tutti i progetti Studio, anche futuri» invece dell'elenco: i progetti nuovi, quelli chiusi che Studio conosce e le cartelle della cartella dei progetti diventano raggiungibili senza nuove spunte. I client esistenti restano sul loro elenco finché non li cambi tu (con una conferma, mantenendo la stessa credenziale). (R-AGA-20)
- Con il nuovo permesso «Gestire progetti» un agente locale può cercare, aprire o riaprire, creare (solo progetti locali, senza GitHub) e chiudere progetti, senza cambiare il progetto in primo piano. Chiudere non cancella nulla; se Studio chiederebbe una conferma (agente al lavoro, modifiche non salvate, coda, automazioni) il progetto resta aperto e la decisione resta a te. (R-AGA-21…R-AGA-23)
- Il catalogo dei comandi include `/sampling` di omp 19.4.2: mostra o imposta temperature, top_p e top_k solo per la sessione corrente.
- Il catalogo dei comandi include `/perf [days]` di omp 19.4.10: mostra dove omp usa più CPU e gli stalli più lunghi quando è attiva la raccolta dei dati sulle prestazioni.
- Studio Wrapped, in Impostazioni → Statistiche, racconta l’anno con omp in capitoli animati: giorni attivi, richieste, token e modelli più usati su questo computer. La cartolina PNG contiene solo totali, senza nomi o prompt. (WRP-001…WRP-004)
- Le domande di avvio che un'altra macchina pone per un task (agenti già al lavoro, file locali da portare nella corsia) compaiono anche qui, con il nome di quella macchina e un'etichetta «Conferma su ‹macchina›» nella riga della coda, e si rispondono da qui; se hai già risposto altrove la domanda si chiude da sola. (R-MI-78)
- Nei progetti presenti su più macchine la coda dice dove partirà ogni task («Su ‹macchina›», «Auto → partirà su …» nell'editor dei task), il cassetto della coda mostra un solo gruppo per repository e il badge della tessera conta i task di tutte le copie. (R-MI-13)
- Le automazioni di un progetto che vive sull'altra macchina si vedono e si modificano da qui ma restano su quella macchina, che le esegue; la testata dice quale. (D-C3)
- Le corsie al lavoro sull'altra macchina mostrano il loro stato nella tessera, e la frase di fine turno dell'agente arriva anche se la chat non è aperta qui. Lo stesso lavoro aperto su due computer produce una sola notifica, e aprendo la tessera l'avviso si spegne ovunque. (R-MI-24, R-MI-31)
- «Copia prompt e screenshot» dell'estensione Chrome Portalino si incolla in un colpo solo: nel composer della chat, del Companion e dell'editor dei compiti il prompt finisce nel testo e lo screenshot diventa un allegato. Da Word, Excel e Outlook si incolla sempre solo il testo.
- `/schedule` nella chat apre un pannello sopra il composer: il messaggio resta parcheggiato e parte nella stessa sessione dopo un intervallo, a un orario o al reset della finestra. Se Studio era chiuso allo scadere non parte da solo. Se la finestra del modello è finita, l'invio chiede se aspettare il reset o mandarlo subito sui ripieghi. Il comando si può fissare nel composer da Impostazioni, Comandi.
- Il catalogo comandi include `/ultrafast` di omp 19.3, che attiva o disattiva il tier Ultrafast sui modelli OpenAI compatibili; si può fissare nella barra di stato del composer.
- Ogni subagente mostra sotto nome e attività provider e modello in uso, livello di ragionamento, occupazione del contesto e costo; segnala se il modello è un ripiego e quando sta riprovando dopo un errore. Vale per il vassoio sopra il composer, la traccia in chat e il cassetto del transcript, dove il nome è ora quello del subagente e il tipo d'agente passa fra i dettagli. (VSUB-001…VSUB-008)
- Nei progetti presenti su più macchine collegate il lavoro dell'agente diventa un commit a fine turno, con i soli file che l'agente ha cambiato e il messaggio «Studio · ‹macchina› · ‹chat›»: arriva da solo sull'altra macchina e si unisce in automatico. Le modifiche fatte a mano restano non committate. Questi commit automatici non eseguono gli hook di git e non chiedono la firma. (R-MI-73)
- «Allinea tutto» nella striscia delle copie: quando le copie non riescono ad allinearsi da sole, Studio committa le modifiche in sospeso di ogni copia libera, le scambia e, se git non riesce a unirle, affida l'unione a un agente che risolve, verifica e committa. Il compito di unione parte sempre su questo computer, anche con l'auto-avvio acceso altrove, e se non parte un avviso dice perché; la striscia nomina le copie spente o occupate anche a giro concluso. (R-MI-74)
- L'anteprima dei prototipi ha il pulsante «Browser», che apre la stessa pagina nel browser di sistema.
- Una clonazione dal selettore dei progetti si può annullare con «Annulla clonazione»; la cartella lasciata a metà viene tolta.
- omp resta allineato fra le macchine collegate: se su un'altra macchina omp è più vecchio, Studio chiede «Aggiornare omp su …?» e, confermato, quella macchina aggiorna omp e si riavvia appena è libera; se è più nuovo altrove, propone di aggiornarlo qui. Vale anche al rientro di una macchina appena aggiornata. Il dettaglio del computer in Dispositivi mostra la sua versione di omp e lo stato dell'aggiornamento. (R-MI-67, R-MI-68, R-MI-69)
- La mappa di «Dispositivi» mostra quali collegamenti sono in uso, inattivi o non raggiungibili e distingue i percorsi diretti, il relay fra computer e Studio Remote. (IMP-009)
- In Statistiche puoi confrontare l’uso di omp delle singole macchine o vedere il totale per lo stesso periodo. Se una macchina non risponde, Studio indica che il totale è parziale. (IMP-010)
- Dal pannello del progetto puoi aprire qui i file e le anteprime già aperti sull’altro computer, senza cambiare scheda in automatico. (IMP-011)
- Le anteprime e i diagrammi creati dall'agente su un'altra macchina si aprono da soli nella finestra che stai usando, nel progetto giusto, e l'anteprima si aggiorna quando il file cambia; due creati quasi insieme non si perdono. (R-MI-77)
- La barra di stato mostra la risposta della macchina del progetto. Il pannello «Macchine» distingue operazioni in attesa, confermate o fallite e dà priorità all’avviso se la macchina cade durante il lavoro. (IMP-005, IMP-006, IMP-008)
- Prima di avviare un lavoro su un progetto condiviso, Studio rileva quali copie sono indietro rispetto a `origin` e permette di aggiornarle o partire comunque; nel primo messaggio il controllo arriva dopo la bolla e le copie si controllano in parallelo. (IMP-007)
- Chip «Macchine» nella barra di stato: stato di ogni macchina abbinata, via e latenza, ultima sincronizzazione, copie da aggiornare, job e aggiornamenti, con un'animazione mentre le copie si sincronizzano. (R-MI-49)
- Le frecce sulla tessera di un progetto su più macchine si muovono mentre le copie si sincronizzano, e l'anteprima indica quando è avvenuta l'ultima sincronizzazione. (R-MI-50)
- Avvisi brevi quando una macchina torna in linea o cade, quando arrivano commit dall'altra macchina e quando un aggiornamento della copia resta bloccato, con il motivo. (R-MI-51)
- Le righe del diario scritte su due macchine diverse nello stesso giorno si uniscono da sole, senza segnalare copie divergenti. (R-MI-48)
- Sulla stessa rete i computer si trovano da soli e si conferma con 6 cifre uguali sui due schermi. Fra reti diverse si usa il codice breve con un server Studio Remote, oppure il codice completo che porta con sé il relay. (R-MI-53, R-MI-54, R-MI-55)
- Il codice per collegare un telefono a Studio Remote si genera anche dal computer. (R-REM-25)
- Consulta il registro delle azioni remote da Impostazioni › Dispositivi, nel dettaglio di ogni computer, e filtralo per progetto. (R-MI-39)
- Esegui build e test su una macchina abbinata in una cartella di lavoro separata, con log, annullamento e recupero degli artefatti. (R-MI-36)
- Dentro Studio Mac e Windows possono compilare in parallelo la stessa Nightly; chi lancia la build raccoglie gli installer e pubblica una sola volta. (R-MI-37)
- Aggiorna l'altra macchina con un clic: scarica subito, poi installa e riavvia quando il lavoro in corso è finito; un aggiornamento che non arriva al riavvio ha un esito e si può ritentare. L'avanzamento e «Annulla download» compaiono anche sulla macchina che esegue un aggiornamento chiesto dall'altra, un pacchetto lasciato su «Più tardi» non viene sostituito dopo quindici minuti e gli errori dell'aggiornamento seguono la lingua dell'interfaccia. (R-MI-10, R-MI-38, R-MI-64)
- Se manca la chiave dal portachiavi, Studio spiega come riprovare o creare una nuova identità. Le decisioni «unisci / non unire» si condividono fra le macchine. (R-MI-43, R-MI-44)
- Apri il server di sviluppo dell'altra macchina dai link `localhost` della chat o del terminale, oppure dal pannello del progetto. (R-MI-40)
- Apri corsie di uno stesso progetto su macchine diverse, ritrovale nella stessa barra e integrale sulla macchina che le ospita. (R-MI-41)
- Con «Continua su…» porta una chat ferma e le sue modifiche a un'altra macchina; l'origine resta consultabile in sola lettura. La partenza resta in sola lettura finché la destinazione non è scrivibile, quindi una destinazione già più avanti o spenta prima di ricevere qualcosa non apre due scrittori; le chat si spostano anche su una terza copia e «Annulla» sparisce quando la corsia riprende un'altra chat. (R-MI-14, R-MI-62)
- Attiva la sincronizzazione delle impostazioni di omp per macchina e categoria. Fissa i ruoli che vuoi tenere locali e scegli quale versione conservare quando un file cambia su entrambe. (R-MI-42)
- Con l'altra macchina spenta si possono aggiungere, modificare e cancellare task nella coda dei suoi progetti: restano qui segnati «in attesa di …», anche dopo un riavvio, e partono verso quella macchina appena torna, una volta sola e nell'ordine in cui sono stati scritti. Un task con un orario già passato al momento della consegna resta in coda e non parte da solo. Riaprendo Studio con l'altra macchina spenta, i suoi progetti restano in barra. La consegna è confermata dalla macchina: un invio che non riesce si ritenta, e una coda verso un progetto chiuso lo dice invece di ritentare all'infinito. Due lavori rinviati allo stesso progetto non si cancellano a vicenda; un errore temporaneo (progetto non ancora aperto, file della coda occupato) li lascia in coda e li ritenta, e la consegna riparte anche se Studio si avvia a freddo o il telefono si chiude nel frattempo. (R-MI-15, R-MI-11, R-REM-22)
- Con più macchine collegate, notifiche e lampeggio dell'icona arrivano solo sul computer usato per ultimo; se sei lontano da tutti da più di 10 minuti arrivano su tutti. (R-MI-31)
- Nelle Impostazioni ogni macchina abbinata dice quando è stata vista l'ultima volta, e quelle non viste da oltre un mese sono evidenziate. Riabbinando una macchina reinstallata, Studio propone di togliere la vecchia con lo stesso nome invece di lasciarla spenta per sempre. (R-MI-29)
- Quando un'altra macchina non risponde, Studio dice se è il relay a non essere raggiungibile da qui o la macchina stessa; una macchina spenta o in sospensione risulta non raggiungibile entro circa un minuto. (R-MI-30)
- Due copie dello stesso repository senza origin non si uniscono più da sole: Studio chiede se sono lo stesso progetto o un fork e ricorda la risposta. Una copia rimasta con l'indirizzo di prima di una rinomina su GitHub resta unita all'altra, e il pannello del progetto propone di aggiornarne l'indirizzo. (R-MI-32)
- I commit e le modifiche non committate viaggiano fra le macchine a pezzi, quindi passano anche file grandi (prima oltre 60 MB si fermava tutto). Lo spazio su disco esaurito si segnala con un messaggio chiaro. (R-MI-33)
- La chiave che identifica questa macchina sta nel portachiavi del sistema (Keychain su Mac, gestione credenziali su Windows) e non più in chiaro in un file. Revocando una macchina si può revocarla anche su tutte le altre in linea. (R-MI-34)
- Branch che differiscono solo per maiuscole (`Feature` e `feature`) su due copie non si sincronizzano, perché su Mac e Windows sarebbero la stessa: compaiono fra le copie divergenti con i due nomi. (R-MI-35)
- Il provider Kiro di omp 18.22.2 compare con il suo nome e il suo logo, distinto da xKiro.
- `Ctrl+1` … `Ctrl+8` (`⌘1` … `⌘8` su Mac) aprono il progetto in quella posizione della barra, `Ctrl+9` l'ultimo; tenendo premuto `Ctrl` (`⌘` su Mac) per un istante compare il numero sopra ogni tessera. (TPR-042)
- `Ctrl+Alt+↓` / `Ctrl+Alt+↑` passano alla copia del progetto attivo sulla macchina successiva o precedente, saltando quelle spente. (R-MI-25)
- Le copie dello stesso progetto su più macchine si sincronizzano via git, direttamente fra le macchine e senza passare da GitHub: ogni Studio legge i commit dell'altro e la copia rimasta indietro avanza da sola con un fast-forward quando l'editor non ha file non salvati e nessun agente ci sta lavorando; le modifiche non committate restano se i commit in arrivo non le toccano, altrimenti la copia torna com'era, senza lasciare un salvataggio di riserva in sospeso, e Studio dice quale file blocca. Nel frattempo la tessera la segna «da aggiornare». Le pull sono tutto-o-niente e non usano lo stash, le differenze di fine riga fra Mac e Windows non rendono «modificata» una copia, e un tentativo fallito non si ripete all'infinito. Studio non fa mai push da solo. Un collegamento simbolico nuovo non blocca più l'avanzamento, le modifiche messe da parte tornano da sole solo sulla stessa branch, un backup di un vecchio formato si recupera anche su una copia già avanzata e un ripristino rifiutato spiega il motivo nella finestra. (R-MI-26, R-MI-27, R-MI-61, R-MI-71)
- Cambiando macchina su un progetto con modifiche non committate, le modifiche seguono il cambio senza domande: file modificati, nuovi e cancellati passano all'altra copia, e su quella di partenza restano recuperabili in un'istantanea che Studio conserva nel repository, senza toccare lo stash. Un avviso dice quante sono arrivate e «Annulla» le riporta indietro. La copia di arrivo non viene toccata se un agente o l'editor ci stanno lavorando, e se il collegamento cade durante l'invio Studio riprova. Limite: le modifiche già in stage restano sulla copia di partenza. (R-MI-28, R-MI-63)
- Quando le copie dello stesso progetto divergono davvero (commit nuovi sulla stessa branch in entrambe, oppure modifiche non committate su entrambe) sopra il composer compare una striscia con il riassunto, «Confronta» per aprire Git e «Più tardi» per ridurla finché le copie non cambiano. Una copia soltanto indietro, o su un'altra branch, non fa comparire l'avviso. (R-MI-22)
- Un progetto di un'altra macchina si può nascondere da questa finestra senza chiuderlo dove gira, e «Chiudi progetto…» chiede su quali macchine chiuderlo, avvisando delle chat al lavoro che verrebbero interrotte. (R-MI-20)
- La coda dei task di un progetto condiviso è una sola: creare, modificare o avviare un task su una macchina si vede subito sull'altra, e i task non hanno una macchina di appartenenza. Le modifiche si uniscono per campo — cambiare il prompt su una copia e l'orario sull'altra conserva entrambe — e un task creato nel frattempo altrove non viene sovrascritto; le cancellazioni viaggiano con la coda e gli orologi non allineati fra Mac e PC non fanno perdere l'ultima modifica, e correggere il testo non riscrive le opzioni dello stesso task. Un task ripreso da una versione 1.10 resta in coda anche sulle copie aggiornate, e avviare subito su un'altra copia un task appena creato non dà più «task non trovato». Limite: due copie dello stesso progetto nello stesso percorso testuale su macchine diverse non sono ancora distinte nella coda (1.11.1). (R-MI-12, F19)
- Lo storico sessioni unisce quelle di tutte le macchine in un elenco solo, con un badge che dice da dove viene ciascuna: riprenderne una di un'altra macchina apre la copia giusta. Il badge compare solo sui progetti presenti su più macchine. (R-MI-12, F19)
- Un task può chiedere su quale macchina partire: la scelta è nel Task Editor e resta modificabile, con «Dove c'è l'auto-avvio» come predefinita, e il task parte lì anche quando lo avvii dal desktop. Se invece il task non è assegnato e la macchina dell'auto-avvio è spenta, «Avvia» parte sulla copia in linea più recente, preferendo questa. (R-MI-13, F17)
- Su un progetto presente su più macchine l'auto-avvio della coda si accende su una sola: accenderlo lì lo spegne sulle altre, anche da un'altra macchina, e i task partono in locale dove è acceso. Anche i task programmati seguono questa regola; con la macchina spenta la coda aspetta invece di trasferire il ruolo. (R-MI-13, F20)
- Sotto il composer compare su quale computer sta girando la sessione, quando il progetto esiste su più macchine: cliccandolo si sceglie l'altra copia e le chat successive nascono lì. Il cambio è disponibile a turno fermo. (R-MI-13, F19)
- Lo stesso repository presente su due macchine compare una volta sola nella barra: le copie si riconoscono dall'`origin` GitHub, o dal primo commit quando l'origin manca, e la tessera indica le altre macchine dove il progetto è aperto. Le corsie da contare sono quelle di tutte le copie. Una chat o un task partono sulla macchina dell'ultima copia usata; su un progetto presente su una sola macchina partono lì. (R-MI-12, R-MI-13, F18)
- Controllo fra istanze di Studio: in «Impostazioni → Dispositivi» si accende il collegamento con un relay proprio, si genera un codice di abbinamento e si abbinano due computer; l'elenco dei dispositivi mostra quali sono in linea e con quali permessi (Lettura sempre, Agenti, File e Git, Terminale), revocabili per macchina, e una macchina senza Agenti né Terminale non legge né scrive fuori dai progetti. Spenta per default, nessun account e nessun servizio di terzi obbligatorio. Le macchine abbinate devono usare la stessa versione di Studio: una Nightly e una stabile non si collegano, e Studio propone di aggiornare l'altra macchina. (R-MI-16, R-MI-17, R-MI-09)
- I progetti aperti sull'altra istanza compaiono nella barra dei progetti con un badge che dice su quale macchina girano, spento quando il computer non risponde: chat, albero dei file, editor, Git, terminale e corsie funzionano come sui progetti locali; ruoli, modelli, quote, allegati, anteprime e Laboratorio sono quelli della macchina che esegue, e i percorsi seguono il suo sistema. Il selettore dei progetti ha una sezione per ogni macchina con le cartelle note, anche quelle non aperte in barra, e aprirne una la apre sull'altra macchina. (R-MI-03, R-MI-04, R-MI-06, R-MI-07)
- Studio riconosce il provider `antigravity-cli` di omp 18.20.2 (Google Antigravity via ACP): la tessera Google Antigravity del setup collega questo provider al posto di `google-antigravity`, messo in pausa da omp; i suoi modelli hanno il logo Antigravity, rientrano nella proposta dei ruoli e le automazioni li trattano come abbonamento, non a consumo.
- Il catalogo dei comandi include `/commit` di omp 18.20.1, che crea un commit con le sole modifiche dell'agente e dei suoi sottoagenti; si può fissare come chip o icona nella riga di stato.
- Studio Remote: la PWA si può ricaricare senza chiuderla e riaprirla, trascinando verso il basso (app installata) o con il pulsante «Aggiorna» nelle Impostazioni.
- Studio si apre come editor di file esterni: compare in «Apri con…» per i file di testo e di codice, senza diventare il programma predefinito, e apre anche i file scelti con `Ctrl+O`, trascinati nella finestra o cliccati come percorso assoluto nel terminale o in chat. Un file dentro un progetto aperto si apre in quel progetto; gli altri finiscono nello spazio «File esterni» della barra superiore, con una chat per ogni cartella (la radice del repository git, se c'è) e il pulsante «Apri cartella come progetto». Le schede si ripristinano al riavvio; chiudendo l'ultimo file esterno lo spazio sparisce e la sua sessione termina. (EXT-001…010, EXT-012, EXT-013)
- L'editor si accorge quando un altro programma modifica un file aperto: senza modifiche non salvate lo ricarica mantenendo cursore e scorrimento, altrimenti mostra un avviso per scegliere fra «Ricarica dal disco» e «Mantieni le mie». Un file cancellato resta aperto e lo segnala; un file che per il momento non si può leggere (per esempio perché l'altra macchina non risponde) resta com'è e l'editor dice che non può verificarlo, senza darlo per cancellato. Vale per i file dei progetti e per i file esterni. (EXT-011)
- L'editor mostra l'anteprima dei diagrammi Mermaid (`.mmd`, `.mermaid`) con le stesse viste del Markdown: codice, divisa e anteprima; se la sintassi è sbagliata compare l'errore. (EXT-006)
- Le tre colonne si possono disporre in qualsiasi ordine, per esempio con la chat al centro e l'editor a destra o con la barra laterale a destra: si sceglie in «Impostazioni → Aspetto → Ordine delle colonne» e vale per tutti i progetti. Barra laterale ed editor mantengono le loro misure quando cambiano posto; in disposizione verticale la barra laterale va a destra se è l'ultima, mentre editor e chat si impilano nell'ordine scelto. (COL-001…008)
- Installazione con un comando su macOS, Linux e Windows: lo script scarica l'ultima versione (stabile o Nightly), ne controlla lo SHA-256 e la installa senza gli avvisi di Gatekeeper e SmartScreen. Su Linux installa l'AppImage nella cartella utente, con voce nel menu e comando `omp-studio`, e gli aggiornamenti automatici funzionano senza password.
- Studio avvisa sotto `omp` 19.2.0, versione minima per le domande HTML dell'agente. La chat resta disponibile e il passo Motore del setup dice «Aggiorna omp», perché installa l'ultima versione disponibile. (SET-010, SET-021, ASK-001)
- Su Windows il chip del setup nella barra segnala quando manca Git Bash, che `omp` usa per servizi, terminali e comandi `!`, e spiega come installarlo; Studio imposta la shell anche a chi aveva già `omp` installato, scrivendola nel `config.yml` che `omp` legge davvero.
- Il setup di primo avvio è un'interfaccia grafica: una finestra sopra la rovina col pi, con un ingresso animato che si salta con un clic, e i passi Motore, Provider, Modello e ruoli, Aspetto, Aggiornamenti, Progetti, GitHub e Riepilogo. I provider si collegano da tessere con il logo: login nel browser, oppure un piccolo terminale per chi chiede una chiave API. Lo stesso accesso dal terminale è in Impostazioni → Modelli → Provider per i provider a chiave API; la variabile d'ambiente resta un'alternativa. Per ogni ruolo Studio propone l'ultima versione della famiglia giusta tra i provider collegati (per esempio Opus per l'agente principale, Haiku per i compiti veloci) e lascia com'è un ruolo già configurato. Chi esce a metà riparte dal passo dove era rimasto; chi preferisce la TUI di `omp` la apre dal piede. (SET-001…043)
- Se l'installazione di `omp` è rotta (per esempio un collegamento che punta a una cartella cancellata), Studio lo dice e offre «Ripara», invece di ripartire come su un computer nuovo. Quando manca un pezzo indispensabile il setup riapre direttamente su quel passo, senza l'ingresso animato. (SET-010, SET-020)
- Ricaricando la finestra di Studio le chat in corso riprendono dove erano: la conversazione si ricostruisce e l'agente prosegue, invece di avviare un secondo `omp` sulla stessa cartella; una chat rimasta senza finestra e mai ripresa si chiude dopo dieci minuti. (R-MI-07, R-MI-11)

### Changed
- Nel cambio macchina il π di pietra del sito si compone sopra i nomi di origine e destinazione. La fase resta leggibile anche senza animazioni. (R-MI-81)
- Avvio, progetti, chat, file, coda e impostazioni distinguono meglio selezione, passaggio del puntatore e focus da tastiera. Il menu delle macchine mostra perché una copia non è disponibile. (R-MI-13, R-MI-62)
- Cambiando progetto o corsia il testo resta visibile durante la transizione. I divisori seguono il puntatore e salvano la misura al rilascio. Pulsanti e scelte rapide rispondono alla pressione e rispettano il movimento ridotto. I menu contestuali lunghi restano aperti mentre scorri le voci o usi le frecce. (PERF-016, COL-005)
- La chat evita di rileggere la cronologia a ogni tasto nella ricerca `@`. Schede, menu di ordinamento e Automazioni si navigano con le frecce. Nel Companion e sul telefono i passaggi tra viste rispettano il movimento ridotto. Sul telefono l’avviso di disconnessione non copre più i comandi dei progetti. (PERF-016, R-REM-02)
- Prestazioni (PERF-003, PERF-005): tessere, pannello Git e albero file condividono lo stato Git e lo aggiornano quando il repository cambia, anche da terminale o editor esterno (su Windows anche un cambio di branch o di HEAD), e anche dopo un fetch fatto fuori da Studio. Le letture ripetute non devono più lanciare tutti gli stessi comandi `git`. In un repository con più di 4.096 cartelle osservabili Studio smette di seguirle una per una e rilegge lo stato ogni minuto mentre il progetto è aperto davanti.
- Prestazioni (PERF-004, PERF-006): fra computer aggiornati, Studio riceve le notifiche dei cambiamenti Git invece di chiedere continuamente se c'è qualcosa di nuovo. Un controllo nel battito rileva gli annunci persi e porta anche l'impronta dello stato Git dei progetti, così il controllo di sicurezza dei progetti dell'altra macchina non costa richieste; con una versione precedente resta il controllo periodico, al massimo ogni dieci minuti.
- Prestazioni (PERF-007, PERF-008): all'avvio le schede salvate sono visibili prima che i progetti finiscano di caricarsi. La sessione attiva ha precedenza sulle altre.
- Prestazioni (PERF-009, PERF-010, PERF-011): lo storico riusa l'indice (una chat appena creata compare anche riaprendo subito lo storico), i messaggi più recenti di una sessione possono comparire mentre `omp` la riapre e le righe fuori schermo pesano meno sul disegno della chat.
- Prestazioni (PERF-012, PERF-013): le librerie incluse nelle anteprime di Studio funzionano anche senza rete. Nel Laboratorio le modifiche riusano il compilatore e aggiornano i soli file interessati.
- Prestazioni (PERF-014): meno controlli della quota quando Studio è inattivo; la lettura dopo un turno resta automatica.
- Accesso agenti: con «Tutti i progetti Studio, anche futuri» e «Gestire progetti» un agente trova e apre anche un repository Git che sta dentro una cartella contenitore della cartella dei progetti (es. `Flowe/flowe-os`), non solo le cartelle al primo livello; worktree e livelli più profondi restano fuori. Un client senza il permesso «Leggere» riceve da accodare, avviare e annullare solo i riferimenti e l'esito del lavoro, non riepilogo, domande o anteprime. (R-AGA-20, R-AGA-22, R-AGA-04)
- Un lavoro avviato dall'accesso agenti parte, come quelli del telefono, nella Principale del progetto quando non c'è un turno o una consegna in corso, anche se la sua sessione è aperta; un worktree nuovo nasce solo se un altro agente sta lavorando lì. Se la Principale è ferma per la quota, o nel suo terminale c'è un testo che stai scrivendo, gli avvii dal telefono e dall'accesso agenti dicono il motivo invece di aprire un worktree, e l'auto-avvio aspetta. Due avvii che arrivano insieme non finiscono più entrambi nella Principale. (R-AGA-24)
- Cambiare macchina dall'indicatore sotto il composer non lascia più secondi senza risposta: le colonne si coprono con un passaggio animato, due computer di caratteri con un flusso dall'uno all'altro, e sotto la fase in corso (controllo, modifiche portate, apertura, ripresa della chat). Quando lo spostamento chiede una decisione il velo si toglie. Con movimento ridotto la scena è ferma. (R-MI-81)
- Le copie di uno stesso progetto su più macchine condividono la larghezza delle colonne: cambiando macchina barra laterale ed editor restano dove sono. (R-MI-80)
- Le azioni verso l'altra macchina non lasciano più momenti muti. Il chip «Macchine» pulsa quando Studio aspetta un'altra macchina e dice quale, per cosa e da quanto. La chat dice «Apro la sessione su ‹macchina›» mentre la sessione parte. Pannello Git, menu del modello, «Apri progetto» e striscia delle copie mostrano «in lettura» con l'ultimo dato noto invece di un vuoto ingannevole («Albero pulito», «Nessun modello trovato»). Avvio di un task, apertura e chiusura di progetti, file, branch, Push, nuove corsie, conferme, aggiornamenti delle altre macchine e impostazioni dei Dispositivi mostrano subito che sono partiti, e un doppio clic non li ripete. (R-MI-84, R-MI-86, R-MI-87, R-MI-88)
- «Nuove chat su» nel pannello del progetto, la scheda di una corsia che vive sull'altra macchina, «Già aperto» e la ripresa dallo storico di una sessione nata altrove passano dallo stesso passaggio animato dell'indicatore sotto il composer e portano con sé le modifiche non committate. (R-MI-85)
- Se l'altra macchina non risponde, una lettura si ferma entro 15 secondi con «‹macchina› non risponde» invece di restare appesa per minuti. Una macchina spenta o sospesa risulta non raggiungibile in pochi secondi, e al risveglio o al cambio di rete Studio si ricollega subito. I clic passano davanti alle sincronizzazioni e ai controlli di fondo. I tempi dei comandi fra macchine finiscono nel registro dei tempi di entrambe. (R-MI-82, R-MI-83, R-MI-89, R-MI-90)
- Studio non apre più finestre del sistema operativo per chiedere, confermare o scegliere file: ogni domanda compare dove nasce l'azione. Eliminare un task dalla coda chiede conferma nella riga stessa (anche con `Canc`). Eliminare un prototipo chiede sulla sua scheda e dice quante revisioni e file si perdono. Il cambio Terminale ↔ GUI con lavoro in corso chiede sotto lo switch, nominando cosa sta girando. Le modifiche locali da ripristinare compaiono in cima alla colonna Git. Una corsia o un prototipo che non si riescono a creare restano come scheda rossa con il motivo e «Riprova». Restano del sistema solo le notifiche. (COM-001…COM-010, COM-018)
- Continuare una chat su un'altra macchina apre una scheda al posto del composer: dice cosa viaggia e cosa resta, fa scegliere il modello sostitutivo e mostra i passi dello spostamento. Se qualcosa lo impedisce, la scheda dice cosa e offre il rimedio («Salva tutto e continua», «Apri in Git», attesa automatica se l'agente sta lavorando). Gli esiti da sistemare dopo restano nella chat come righe con l'azione da fare. (COM-005, COM-007…COM-009)
- Allegare file, aprire file con `Ctrl+O`, aprire una cartella come progetto, scegliere la cartella dei progetti, la configurazione iniziale, l'esportazione dei prototipi e gli upload chiesti da una pagina nel browser usano uno sfogliatore di Studio. Lo sfogliatore segna i repository git, ha il percorso digitabile e può mostrare il disco della macchina abbinata: fuori dalle cartelle dei progetti solo con il permesso File, e solo le cartelle. `Ctrl+O` cerca fra i file del progetto. Il trascinamento dal file manager resta. (COM-011…COM-017)
- Gli errori del collegamento fra computer dicono cosa succede e su quale macchina (permesso spento e dove accenderlo, versione diversa, abbinamento revocato, macchina irraggiungibile); l'ultimo resta visibile in Impostazioni › Dispositivi. Un avvio remoto senza risposta scade entro un minuto invece di cinque e dice che l'esito non è noto. (R-MI-79, R-MI-76)
- Dopo ogni aggiornamento di Studio scaricato, la cartella temporanea degli installer tiene solo quello nuovo e quello della versione in uso, per poter tornare indietro; gli installer più vecchi vengono eliminati invece di accumularsi a ogni Nightly.
- Changelog e documenti di progetto (`docs/progetto`) si uniscono per righe come il diario, in tutti i progetti: due macchine che aggiungono una voce nello stesso punto ottengono entrambe le voci invece di un conflitto. (R-MI-72)
- Gli errori attesi (sessione chiusa, collegamento perso, macchina spenta, comandi di contorno scaduti) non compaiono più come avvisi gialli nella chat: vanno nel log di Studio, con un nuovo tentativo silenzioso.
- Gli errori verso un'altra macchina dicono, per esempio, «Windows non raggiungibile» invece del testo tecnico con l'identificativo della macchina.
- Un'unione delle copie produce un solo avviso, quello dell'unione. (R-MI-51)
- Le scorciatoie da tastiera globali non agiscono più mentre è aperta una finestra di dialogo.
- Le chat che non sono a schermo non ascoltano più fuoco, visibilità e trascinamento dei file e non ricevono i progressi dei subagenti, che si riallineano quando torni sulla chat.
- Automazioni, scheda dei subagenti, schemi a fasi e schermata iniziale usano i colori e le dimensioni del tema: si leggono bene anche nei temi chiari.
- Studio è allineato a omp 19.4: il setup e il catalogo dei comandi seguono la nuova versione, il Piano segue i prompt della nuova versione, il Laboratorio continua a segnalare all'agente i problemi del proprio funzionamento e a consultare la documentazione degli strumenti, e le impostazioni generate usano i nuovi nomi di omp per i comandi degli strumenti.
- Le copie dello stesso progetto si sincronizzano subito: quando l'altra macchina committa, quando torna in linea, quando torni sulla finestra, quando apri il progetto e quando un agente finisce il turno, invece che al massimo una volta al minuto. Un giro non riuscito si ritenta da solo e, se continua a fallire, compare un avviso con il motivo. L'avanzamento avviene anche con una chat del progetto aperta e ferma sull'altra macchina, o con file non salvati di altri progetti. (R-MI-57)
- I commit arrivati su GitHub si applicano da soli con un fast-forward, con le stesse sicurezze della sincronizzazione fra macchine: niente più «N commit da scaricare» da sistemare a mano. Studio non fa mai merge, rebase o push da solo verso GitHub. Un avanzamento non si perde se il giro delle copie tiene occupata la cartella. (R-MI-58)
- Il diario non va più in conflitto: le righe scritte su macchine diverse, anche non committate, si uniscono in ogni sincronizzazione, pull o stash, e non finiscono più parcheggiate nello stash. (R-MI-59)
- Quando due copie si uniscono toccando solo diario, changelog e documenti di progetto, l'avviso dice «Diario, changelog e documenti uniti con …» invece di «Diario unito». (R-MI-72)
- Il diario modificato da un agente si committa da solo a fine turno, solo quel file. (R-MI-60)
- Due copie con commit diversi sulla stessa branch si uniscono da sole quando git non trova conflitti, con un solo commit di unione uguale su tutte le macchine. Se ci sono conflitti la striscia sopra il composer nomina i file e «Risolvi» affida l'unione a un agente con il compito già scritto. (R-MI-61)
- Se cambi macchina mentre l'agente lavora, il cambio si prenota e avviene da solo a fine turno, con «Annulla» sotto il composer. Prima di spostare una chat Studio allinea da solo le due copie, anche quando quella di partenza è indietro. Cambiare macchina su una chat vuota non chiede più di aspettare la fine del turno; quando il cambio è impedito, il messaggio dice cosa lo blocca e su quale macchina, e un secondo clic non avvia un secondo trasferimento. (R-MI-62)
- Quando questa macchina passa a una versione più recente di Studio, le macchine abbinate più vecchie si aggiornano da sole appena sono libere. Il modale di aggiornamento mostra una riga per ogni macchina abbinata, con lo stato e «Aggiorna». (R-MI-64)
- «Pubblica» non tenta più un push che GitHub rifiuterebbe: se mancano commit da GitHub propone «Scarica e pubblica». (R-MI-65)
- Le Impostazioni raggruppano le preferenze di omp, Studio e area di lavoro; Modelli, Ruoli e Provider si aprono direttamente. Le preferenze di Studio restano locali. (IMP-001, IMP-002)
- Per abbinare via codice scegli se mostrarlo o inserirlo. Studio indica quando contatta il server, quando aspetta l’altro computer e l’esito dell’abbinamento. (IMP-003)
- Nella schermata Aggiornamenti puoi vedere la versione delle macchine abbinate e chiedere l’aggiornamento dell’altra macchina. (IMP-004)
- Quando sposti un file nel Cestino dall’albero, il nome viene depennato in rosso e le righe sottostanti risalgono. Con movimento ridotto, la riga sparisce subito. (FT-001)
- «Remote» e «Altre istanze» diventano un'unica sezione «Dispositivi» nelle Impostazioni. Contiene un solo nome per questo computer, un solo «Server di collegamento» (gli indirizzi separati restano in «Avanzate»), l'elenco di computer e telefoni con una pagina di dettaglio per ciascuno e il pulsante «Aggiungi dispositivo». (R-MI-52, R-MI-56)
- Studio Remote mostra un solo elenco con i progetti di tutte le macchine: un progetto aperto su più computer compare una volta, con il glifo delle macchine, e si apre sulla copia che aspetta una risposta o su quella usata per ultima. Coda e storico uniscono le copie, ogni lavoro dice su quale macchina parte e la si sceglie anche in Nuovo lavoro; le quote sono divise per macchina. Con una macchina spenta i suoi progetti restano in elenco e i lavori messi in coda le arrivano alla riaccensione. (R-REM-17…R-REM-23)
- In modalità Piano l'agente raccoglie le domande in un solo modulo per giro, con l'opzione consigliata già selezionata, come in omp 19.
- `Ctrl+Shift+Tab` passa al progetto precedente, anche dal composer, dal terminale e dall'anteprima; le corsie si scorrono con `Ctrl+Alt+←/→`. (TPR-041, ANT-012)
- Le tessere della barra dicono dove gira il progetto con un glifo senza testo al posto del badge con il nome della macchina: schermo con le onde per un'altra macchina, schermo barrato se non risponde, uno schermo per copia quando il progetto è su più macchine (pieno quello in uso) e il segno ≠ in ambra quando le copie divergono. Il glifo non cambia più cliccando la tessera, e il lettore di schermo legge la macchina. Sui temi chiari l'ambra dei segni grafici è più chiara, per riconoscerla accanto ai grigi. (R-MI-19)
- L'anteprima di un progetto mostra prima la macchina su cui gira e in fondo le altre dove è disponibile; il pannello del progetto ha la riga «Macchine», che apre una vista dove scegliere su quale macchina partono le nuove chat e i task e su quale parte da sola la coda, e da cui copiare il percorso di ogni copia. (R-MI-23)
- Il selettore dei progetti è un elenco solo per tutte le macchine, in tre gruppi («In questa finestra», «Aperti su altre macchine», «Chiusi»), con le macchine di ogni progetto a destra e i filtri per macchina; una cartella chiusa si apre sulla macchina scelta. (R-MI-21)
- Le chiamate interne fra Studio distinguono la macchina di destinazione e vengono eseguite lì, mai sul disco di chi guarda; quelle non consentite dai permessi si rifiutano. (R-MI-06, MI01)
- I tab dei progetti mostrano un'anteprima in sola lettura al passaggio del mouse; i comandi si aprono dai tre puntini o con il tasto destro in una card stabile, con viste interne, chiusura sempre visibile, nome e sigla modificabili, colori dal tema e percorso relativo alla radice progetti. Dopo un riordino la card resta ferma finché il puntatore è dentro. (TPR-001…011, TPR-031…032, TPR-037…038)
- Le schede dei progetti nella barra superiore scivolano al nuovo posto quando si spostano con le frecce del menu del progetto o si trascinano, invece di saltare di colpo; con il movimento ridotto lo spostamento resta immediato. (TPR-039)
- La Coda del progetto mostra titolo, modello con logo e quattro azioni compatte: avvio, nuovo worktree, modifica e programmazione. Gli avvii restano in background, con Ctrl/Cmd per seguirli; le label degli interruttori sono cliccabili e i menu figli non chiudono la card. (TPR-012…017)
- Dal menu del progetto Git cambia realmente il branch della Principale e scarica gli aggiornamenti fast-forward con i blocchi di sicurezza; Corsie e prototipi separa aperte e chiuse, apre la revisione dal worktree e conferma le eliminazioni sulla stessa riga, indicando il lavoro da perdere e annullando dopo cinque secondi. (TPR-018…030)
- Passando una chat dal terminale alla GUI la conversazione vecchia sparisce subito: mentre `omp` si avvia compare il caricamento, poi la chat si ricostruisce a blocchi man mano che arrivano i messaggi, con segnaposto e il conteggio di quelli ancora da caricare. Lo stesso vale quando si riprende una sessione dallo storico.
- I reset di quota salvati seguono l'impostazione di riscatto automatico per finestra di OMP 18.18.7 (5 ore, settimanale e, per Claude, Fable): la scheda e il pannello dei consumi mostrano la regola della finestra a cui il reset si applica.
- L'installer Windows ha una schermata dedicata con la rovina ASCII animata, tema chiaro/scuro di Windows e opzioni per cartella e collegamento sul desktop; gli aggiornamenti restano silenziosi. La grana dello sfondo resta ferma, senza sfarfallio, e il π reagisce al puntatore e all'installazione. (IWN-001…011)
- Nel modulo HTML delle domande la raccomandazione si distingue dal resto del testo e l'opzione già segnata dal modello porta «Consigliata». Radio e caselle si riempiono al passaggio di stato; menu, data e intervalli sono controlli di Studio. «Altro…», una volta scelto, diventa la riga in cui si scrive.
- Le domande dell'agente usano il nuovo modulo HTML di OMP: tutte le sezioni sono visibili e modificabili prima dell'invio, con scelte, numeri, testo, immagini e diagrammi, anche in Companion e Studio Remote, e aspettano sempre l'invio esplicito. Da omp 19.2 le domande compaiono con le immagini del modulo; con omp 19.4 Studio disegna anche i diagrammi Mermaid e le carte sì/no. Due domande nello stesso messaggio dell'agente si aprono una dopo l'altra: la seconda aspetta la tua risposta alla prima. Ogni sezione offre «Aggiungi nota o immagine»; ridurre la scheda o cambiare progetto conserva la bozza. (ASK-001, ASK-002, ASK-006…012, ASK-014)
- Studio Remote: aggiunte animazioni fluide su tutte le interfacce della PWA secondo il design system di Studio. I fogli modali e i dialoghi ora scendono e sfumano alla chiusura invece di sparire all'istante; la chat a schermo intero entra ed esce con transizione a scorrimento laterale stile nativo mobile; l'espansione dei rami e della coda dei progetti si srotola morbidamente con rotazione sincronizzata della freccia; il vassoio comandi `/`, il banner di attenzione esterna, il banner offline e il pulsante per scorrere in fondo hanno transizioni dedicate in entrata e uscita; bottoni, chip e righe offrono un micro-feedback tattile alla pressione. Tutte le animazioni si azzerano automaticamente con `prefers-reduced-motion`.
- I pulsanti Companion, Coda e Controllo remoto passano dalla barra superiore alla barra di stato in basso, accanto alle automazioni: la barra superiore resta libera per le tessere dei progetti.
- Su macOS Studio è firmato con un'identità stabile propria invece della firma ad-hoc, e le build automatiche usano la stessa identità di quelle locali. Al primo avvio di questa versione macOS chiede ancora una volta l'accesso al portachiavi e alle cartelle protette: scegli «Consenti sempre», e dagli aggiornamenti successivi non viene più chiesto.
- La finestra del DMG di installazione su macOS ha un aspetto nuovo: un π monumentale di marmo in un paesaggio alpino, con il π composto da caratteri ASCII fini e una resa fotografica a grana di pellicola. OMP Studio sta a sinistra e la cartella Applicazioni a destra.
- Allineamento a OMP 18.19: i todo non hanno più lo stato «bloccato», tolto da OMP. Vassoio, righe e tracce della chat mostrano solo in attesa, in corso, completato e abbandonato; i todo bloccati delle sessioni precedenti appaiono in attesa, come li riprende OMP.
- Chiarimento sul Browser Studio annunciato nella 1.5.0: con l'`omp` pubblico la pagina dal vivo, la presa di controllo e la modalità privata non sono disponibili, perché la parte del runtime su cui si basavano non è mai stata pubblicata. Studio continua a mostrare riepilogo e screenshot delle azioni del tool `browser`; la versione dal vivo è in riprogettazione.

### Fixed
- Windows: Studio non apre più ogni pochi secondi finestre di console vuote mentre aggiorna lo stato Git dei progetti.
- Risolte due vulnerabilità nella libreria che filtra i contenuti HTML e SVG mostrati da Studio (anteprime, moduli delle domande dell'agente, diagrammi Mermaid in chat).
- La scheda del comando `/slow` non propone più `/slow status`, tolto in omp 19.4.2: lo stato si legge con `/session info`.
- Su macOS Studio poteva chiudersi di colpo mentre arrivavano le risposte ai comandi, per esempio con l'altra macchina collegata: un'eccezione del sistema durante una richiesta già annullata dalla pagina chiudeva l'intera app invece di essere ignorata.
- La chat ripresa mostra sempre lo storico anche quando omp è lento a rispondere ai comandi di contorno: niente più chat vuota con «La chat non ha finito di aprirsi».
- Riaprire o cambiare chat mentre lo storico si carica non mescola più due conversazioni.
- Una compattazione automatica a metà risposta non fa più sparire il testo in arrivo.
- Un task avviato mentre la chat si apre torna in coda se la chat si chiude, cambia o si dirama; con Stop viene scartato.
- La risposta a una domanda ormai scaduta non finisce più sulla domanda nuova, nemmeno dalla Companion. (ASK-009)
- Dopo uno Stop, una fine turno arrivata in ritardo non produce più notifica, heads-up né analisi del turno.
- Le automazioni di tipo comando legate a un progetto tornano a partire e non lasciano più il progetto bloccato. (AUT-042)
- Un omp, git o gh che non risponde non blocca più per sempre quote, verifiche dei provider, scheduler delle automazioni o suggerimenti dei ruoli: passata la scadenza il processo viene fermato.
- Se una card della chat non riesce a disegnarsi resta una riga con «Riprova»: la conversazione e il testo che stavi scrivendo non spariscono più.
- Lo streaming resta fluido anche nelle chat molto lunghe: la risposta in arrivo, i piè di turno e le righe dei todo non si ricalcolano più da capo a ogni frame.
- Chiudendo Studio subito dopo una modifica, impostazioni e code non si perdono più; se il salvataggio delle impostazioni non riesce, Studio lo dice.
- Il pulsante «Configura» della quota non configurata ora compare, anche dalla Companion.
- Gli avvisi in basso si impilano invece di sovrapporsi, e un errore che si ripete ricompare.
- «Copia percorso», «Apri nel terminale» e «Duplica prototipo» danno un riscontro visibile anche quando non riescono.
- Il terminale si accorge da solo quando il suo processo esce, invece di restare su «in esecuzione».
- «Installa aggiornamento» non può più partire due volte insieme.
- Con l'interfaccia bloccata, un secondo Cmd+Q o «Esci» dal tray dopo 10 secondi chiude comunque Studio, con la chiusura ordinata dei processi. (AUT-054)
- All'avvio non compare più l'errore di permessi del listener delle notifiche di sistema.
- Il Doctor non dichiara più sano un repository Git senza cartella di lavoro.
- Studio Remote non si scollega più da solo quando torni all'app dopo averla lasciata in background, e riconnettendosi si riapre più in fretta.
- Su Windows Studio non si chiude più all'improvviso, senza messaggi: un difetto di Tauri corrompeva la memoria quando l'app lavorava su più thread, soprattutto con il collegamento fra macchine attivo.
- Dopo l'aggiornamento di omp «Riavvia applicazione» chiude e riapre davvero Studio: prima ricaricava solo l'interfaccia e agenti e terminali restavano sulla versione vecchia di omp. (R-MI-70)
- Chiudendo un progetto dalla finestra principale, la Companion lo rimuove subito da «Da leggere» e chiude la relativa scheda, se aperta.
- «Interrompi» e le relative scorciatoie restano disponibili mentre la chat aspetta un lavoro in background; a lavoro concluso sparisce anche «Forza arresto». (ATT-003)
- Con Studio chiuso nella menu bar o nell'area di notifica, un click sull'icona nel Dock del Mac o nella taskbar di Windows riapre la finestra: prima non succedeva nulla e bisognava passare dall'icona di sistema. (AUT-107)
- Con omp 19 le card dei tool, il vassoio dei subagenti e la riga di attività mostrano di nuovo lo scopo di ogni azione: omp 19 lo spegne fuori dal terminale, Studio lo riattiva per chat, Laboratorio e automazioni.
- `/handoff` con omp 19 compatta il contesto sul posto con il riassunto di passaggio consegne e mostra i token risparmiati: la chat non si svuota più e non compare più l'avviso «nuova sessione avviata».
- Studio Remote torna a riconoscere quali modelli accettano immagini: prima ogni modello sembrava accettarle, anche quando non poteva.
- Nel popover delle quote, «Aggiorna» ricarica i consumi e lascia il pannello aperto.
- Dopo aver risposto a una domanda dell'agente, la scheda «L'agente sta preparando le domande…» non ricompare più sotto la chat restando appesa finché l'agente non finisce di lavorare.
- Lo screenshot di un'anteprima arriva anche quando la pagina ha commenti HTML o immagini esterne: prima la cattura falliva e l'agente restava senza immagine. (ANT-010)
- Nella risposta a una chat dalla Companion, con i suggerimenti di comandi, skill o file aperti, Tab e Invio scelgono il suggerimento come nel composer della chat, le frecce lo cambiano ed Esc chiude l'elenco: Tab non porta più il fuoco sul pulsante d'invio e Invio non spedisce il messaggio a metà.
- Nella barra superiore, lo stato dell'agente sulle tessere Scratchpad e sulle bozze libere del Laboratorio (spinner di caricamento al lavoro, anello di attenzione e anello di fine turno) non si sovrappone più all'icona del fantasmino o della beuta, rispettando la corretta spaziatura.
- La scorciatoia della Companion ora la chiude anche quando è fissata come widget, se la finestra è attiva; se è aperta ma in secondo piano la porta davanti senza ripetere l'animazione di apertura.
- Dopo l'arresto forzato di un agente bloccato, «Nuova chat» e l'invio di un messaggio riaprono `omp` dalla GUI, senza dover passare dal terminale.
- La chat non si blocca più durante i comandi lunghi con molto output (per esempio una pubblicazione con MSBuild): Studio scarta la traccia di esecuzione dei comandi che `omp` allega a ogni aggiornamento e che arrivava a centinaia di KB al secondo, rallentando la chat e lasciandola su «In esecuzione» a comando già finito.
- L'editor colora anche i file con estensione sconosciuta riconoscendoli dalla prima riga, come VS Code: `<?xml …` (ad esempio i `.rli`) diventa XML, `<!doctype html>` HTML, e gli script con `#!` shell, Python o JavaScript.
- In Companion, incollare un messaggio riconosce subito i tag già completi: `#progetto`, `@file`, `/direttiva` o comando e `!ruolo` o modello diventano gli stessi badge che compaiono mentre si scrive, anche in mezzo al testo.
- In chat, mentre Composer, Grok e gli altri modelli Cursor usano gli strumenti, la risposta scritta dopo resta visibile sotto i passaggi: non compare più solo riaprendo la sessione.
- I blocchi di codice nella chat si leggono anche sul tema scuro: prima di aprire un file i colori della sintassi erano quelli del tema chiaro e il testo si confondeva con lo sfondo.
- Con l'interfaccia in inglese non restano più testi in italiano: strumenti e risultati dell'agente, comandi `/`, Laboratorio, automazioni, impostazioni, avvisi di quota, errori di aggiornamento, installazione, Git, corsie e file, notifiche e finestre native, comandi da Studio Remote e notifiche push. Gli errori del backend e delle estensioni seguono la lingua scelta, che si può cambiare senza riavviare.
- Con l'interfaccia in inglese restavano testi in italiano: la sezione «Apri branch» del menu `+` delle corsie, la Principale nella finestra degli agenti concorrenti, l'avviso in chat quando una corsia finisce e la pagina vuota dei nuovi prototipi del Laboratorio (titolo compreso). Ora seguono la lingua scelta.
- L'aggiornamento di Studio non si blocca più con l'errore 504 subito dopo la pubblicazione di una nuova Nightly: l'installer si scarica dall'indirizzo stabile del file su GitHub invece che da quello legato al nome della release.
- In chat un turno che aspetta ancora un comando o un subagente in background non sembra più finito: invece del piè di fine turno compare «Non ha finito: aspetta …» con il nome del lavoro in corso, e l'avviso che chiudere Studio lo interrompe. Il piè compare quando l'agente ha davvero finito.
- La chat mantiene lo stato «al lavoro» quando un risultato in background riavvia l'agente durante il riallineamento: non spegne più lo streaming come se il lavoro fosse concluso. (ATT-003)
- In chat, se ti sei allontanato dal fondo, lo scorrimento automatico riprende da solo solo mentre un agente sta lavorando e dopo 10 secondi senza che tu interagisca con il progetto (chat, editor o anteprima), contati dall'ultima interazione: leggere una risposta mentre guardi un'anteprima o apri file non ti riporta più in fondo.
- Nella Companion le righe di «Da leggere» e «Lavori in corso» non si sovrappongono più: nome del progetto e anteprima della risposta restano sulle loro righe e, se le voci non entrano, l'elenco scorre.
- Il pannello del contesto mostra i «File di istruzioni» (AGENTS.md e simili) come voce propria con etichetta tradotta, come li separa `/context` da OMP 18.18.9, invece di una riga in inglese in fondo.
- La scheda del comando `/mcp` non cita più la ricerca nel registro Smithery, rimossa da OMP 18.18.9.
- Una card di anteprima di solo HTML/CSS non passa più da React e Babel, che la rompevano con un «Script error.» opaco.
- Una compattazione automatica interrotta o fallita non compare più in chat come riuscita: la riga sparisce e l'errore compare fra gli avvisi.
- Riprendendo due sessioni dallo storico in rapida successione si apre solo l'ultima scelta, e la corsia resta occupata finché non è aperta: un task in coda non può più partire sopra la chat che stai riprendendo.

### Removed
- Dal solo popover dei progetti: scorciatoie per terminale ed editor esterno, «Chiudi altri progetti» e collegamenti duplicati «Nuovo task»/«Tutte le code» nella vista Coda; terminale, editor, Nuovo task e coda aggregata restano nelle altre superfici. Rimozioni confermate il 2026-11-13. (TPR-034…036)
## [1.10.0] - 2026-11-05

### Added
- Nuova funzione Automazioni: pianifica ed esegui prompt AI e comandi script con trigger a calendario, eventi Git e modifiche ai file su progetti singoli o multipli. Include wizard a cinque passi, creazione assistita con AI in sola lettura, gestione bozze, esecuzioni con transcript dedicati, archivio delle uscite e quote protette multi-account.
- Presenza desktop nativa: icona di sistema (system tray su Windows e menu bar su macOS) per continuare le esecuzioni con finestra nascosta, gestione della chiusura, protezione da uscite accidentali durante lavori in corso e avvio automatico al login opzionale. I dialoghi di prima chiusura e di uscita con lavori in corso seguono lo stile di Studio, con l'elenco dei lavori attivi e quelli che aspettano una risposta.
- Lavori in background: una sola coda nella finestra principale genera i titoli di task e sessioni, mantiene l'indice dello storico, aggiorna i progetti da Git e controlla gli aggiornamenti senza dover aprire le schede relative. In «Impostazioni → Processi in background» trovi l'interruttore generale, l'attivazione di ogni lavoro, il modello da usare per i lavori AI e la soglia di quota sotto cui i modelli in abbonamento si fermano.
- Nella barra inferiore un'icona mostra i lavori in corso e in attesa; dal popover puoi interrompere il lavoro corrente, mettere in pausa o riprendere ogni lavoro, avviarlo subito o fermare tutto.
- Le anteprime del Laboratorio e dei prototipi UI mostrano «Rendering dell'anteprima…» mentre la nuova versione si carica, al posto del riquadro bianco, e confermano con «Anteprima aggiornata» quando l'aggiornamento è pronto.
- Nuova sezione «Impostazioni → Statistiche»: costo stimato a prezzi API, richieste, token, cache ed errori di tutte le sessioni di omp nelle ultime 24 ore, 7 o 30 giorni, con l'attività nel tempo, i modelli usati (quota, costo, velocità), i progetti per costo con quello aperto in evidenza e la quota di lavoro dei subagenti. Cambiando intervallo o all'arrivo di nuovi dati i numeri scorrono dal valore precedente e grafici e barre si aggiornano con una transizione morbida. «Dashboard completa» apre la dashboard web di omp con richieste, errori, tracce e tool.
- Laboratorio: prima di costruire, l'agente esplora il progetto e prepara un brief con una breve intervista; puoi commentarlo e correggerlo come un Piano, e Studio sblocca le modifiche solo dopo la tua approvazione. Poi scegli «Compatta e continua» o «Continua così com'è», senza cambiare sessione; vale anche per bozze libere e prototipi precedenti privi di approvazione. (R-LAB-01…04, R-LAB-08)
- Laboratorio: scegli fra Fedele, Varianti divergenti, Flusso e Libera; le varianti confrontano gli stessi dati e operazioni con un autore distinto per proposta, e il brief accompagna revisioni e consegna alla Principale. Gli screenshot dell'app reale restano allegati manuali facoltativi. (R-LAB-04…06)
- Prewalk: il pulsante nella riga di stato e `/prewalk` aprono una scheda sopra il composer che mostra se il prewalk è spento, attivo (e verso quale modello passerà) o già passato. Dalla scheda scegli la destinazione (un ruolo come @smol o @task, oppure un modello preciso) e il modello a cui torna «Ripeti»; la scelta vale anche per le nuove chat e per il terminale. `/prewalk <modello>` cambia destinazione solo per la chat corrente (richiede omp 18.14.0 o successivo). (PRW-001…005)
- Modelli → Ruoli: nuova scheda «Modello per singolo subagente». Attivandola puoi scrivere in chat, per esempio, «usa subagenti con gpt-6-astra» e l'agente li avvia su quel modello invece di quello del ruolo task. Sono ammessi solo i modelli già assegnati a un tuo ruolo o quello attuale della chat; puoi restringere l'elenco e fissare uno sforzo di ragionamento massimo. Se un agente ha un modello fisso in `task.agentModelOverrides` omp rifiuta la scelta: la scheda lo segnala e ti lascia togliere quell'override, con conferma (richiede omp 18.14.2 o successivo). (SUB-001…008)
- Studio Remote: «Nuovo lavoro» parte dal testo e segue le regole della coda di Studio: «Avvia ora» usa la Principale se è libera, altrimenti apre un nuovo worktree, e «Metti in coda» lo salva da avviare tu, al reset della quota o a un orario. Scegli progetto, nuovo worktree, ruolo, modello, ragionamento, direttive e immagini. (R-REM-09)
- Studio Remote: la coda di ogni progetto compare sotto i suoi rami. Dal telefono modifichi un lavoro in tutte le sue impostazioni senza troncarne il testo, lo programmi, lo sposti, lo elimini o lo avvii anche in un nuovo worktree; prewalk e contesto editor restano come li hai impostati in Studio. (R-REM-11, R-REM-12)
- Studio Remote: le conferme di avvio di un nuovo worktree, cioè troppi agenti attivi e file locali da copiare, si rispondono anche dal telefono; la risposta data su un dispositivo chiude la domanda sull'altro. (R-REM-10)
- Studio Remote: la striscia delle quote mostra i provider in uso; toccandola vedi tutti i provider configurati, come nel popover di Studio, con i progetti che li usano e il pulsante Aggiorna. (R-REM-08)
- Regole delle anteprime: aprendo un progetto Studio crea `.omp/preview.md` con una copia di DESIGN.md e PRODUCT.md (o un modello da compilare) e lo mostra in Agente → Regole. Puoi dare alle anteprime regole diverse da quelle del prodotto senza toccare i due file; l'agente lo legge prima di creare un'anteprima, usa i token del progetto, scrive i dati di esempio nella lingua di Studio ed evita le decorazioni generiche. (ANT-001…008, ANT-011)
- Le anteprime create dall'agente confermano il risultato: Studio le esegue in background e restituisce all'agente l'esito, gli errori JavaScript con la riga e, se li chiede, uno screenshot. L'agente non apre più browser o server per controllarle. (ANT-009, ANT-010)
- Nelle domande dell'agente puoi allegare un'immagine alla risposta: «Allega immagine» accanto alla nota, oppure Ctrl+V sulla scheda. Lo screenshot parte insieme alla risposta, senza dover scrivere un secondo messaggio. (R-LAB-04)

### Changed
- Le chiamate agli strumenti mostrano azioni più leggibili e dettagli tecnici espandibili. Le attese distinguono lavori in corso, messaggi ricevuti, interruzioni ed errori; mostrano nomi solo dai dati disponibili, con durata e accesso ai subagenti, senza confondere la fine dell'attesa con la fine di tutti i lavori. (ATT-001…005)
- Lo storico delle sessioni usa un indice locale persistente e si apre subito anche dopo il riavvio; i titoli delle sessioni passate vengono generati anche senza aprire lo storico.
- L'indicatore della barra inferiore unifica le automazioni personali e la generazione titoli in background, mostrando lo stato di massima urgenza, le occorrenze in corso e quelle in attesa; le attività di manutenzione interna (indice, fetch da Git, verifica aggiornamenti) proseguono sempre in background in modo invisibile.
- L'aggiornamento automatico da Git riguarda tutti i progetti aperti, non solo quello attivo, e il controllo degli aggiornamenti di Studio e omp si ripete periodicamente. Gli interruttori che prima stavano in altre sezioni delle Impostazioni sono ora in «Lavori in background».
- L'indicatore dei processi in background si sposta all'angolo sinistro della barra inferiore con lo stesso stile e assenza di riquadro dei pulsanti di versione di Studio e omp.
- Le automazioni in corso restano discrete nella barra inferiore: testo grigio e segno fermo e attenuato, senza colore azzurro né pallino pieno col numero; lo vedi se guardi lì, ma non richiama l'attenzione.
- Studio Remote è pensato per il telefono: la pagina iniziale mostra una macchina alla volta e ogni progetto aperto una sola volta, prima quelli che ti aspettano, poi quelli al lavoro, poi quelli fermi; toccandolo apri la chat della richiesta o del ramo, oppure lo espandi per vedere rami, coda e storico. La chat ha un'intestazione su una riga, i passaggi dell'agente raccolti in una riga, un campo di scrittura compatto che mostra ruolo, modello e invio in coda solo mentre scrivi, e le anteprime a schermo intero. Su schermo largo elenco, chat e anteprima stanno affiancati. (R-REM-01…07, R-REM-13…16)
- I processi in background nelle attese e nei controlli dei job mostrano a cosa servono, con le parole dell'agente, invece del solo comando; con omp precedente alla 18.15 resta il comando (ATT-002).
- Quando omp riduce l'output di un comando bash (da omp 18.16), la scheda del comando indica il filtro usato e i byte prima e dopo, per esempio «git 120.4KB → 3.2KB».
- Studio si apre più in fretta. Terminale, editor, Impostazioni, coda, configurazione iniziale e finestre di aggiornamento e novità si caricano a fine avvio, in sottofondo, e sono già pronti quando li apri. La finestra Companion nasce a fine avvio invece che insieme alla finestra principale. All'avvio si caricano coda e corsie del solo progetto attivo, gli altri subito dopo.
- A riposo Studio controlla lo stato Git dei progetti una volta al minuto invece che ogni 2,5 secondi. Commit e cambi di branch fatti nella cartella del progetto si rilevano subito come prima, mentre nelle corsie worktree possono servire fino a un minuto.
- Le chat lunghe restano fluide mentre l'agente scrive: la conversazione non viene più ricalcolata per intero a ogni pezzo di testo ricevuto, e i messaggi dell'agente arrivano all'interfaccia in blocchi più grandi, con meno lavoro per la finestra.
- Impostazioni dei modelli, account, coda dei task, anteprime e Companion leggono e salvano i file senza bloccare l'interfaccia. La revisione di una corsia prima dell'integrazione esegue i controlli Git in parallelo.

### Fixed
- «Ctrl+Tab» cambia progetto anche con il focus dentro un'anteprima HTML o del Laboratorio, senza dover prima cliccare sul composer; anche «Ctrl+Shift+Tab» continua a cambiare corsia dall'anteprima. (ANT-012)
- Tavily e gli altri motori di ricerca restano riconosciuti nei ruoli e nelle riserve senza falsi avvisi su credenziali «web» mancanti; i cataloghi distinguono ricerca e chat, e i conteggi separano modelli e assegnazioni interessate. (SAL-001, SAL-002, SAL-005)
- Nei provider e negli avvisi dei modelli l'accesso salvato è distinto dall'accesso verificato: Command Code segnala quando occorre accedere di nuovo, senza confondere errori di rete, quota esaurita o un singolo account non valido con la disconnessione dell'intero provider. (SAL-003, SAL-004, SAL-006)
- Nel popover delle quote, «Accedi di nuovo» avvia il login del provider direttamente da ogni account con credenziali disabilitate o scadute; alla chiusura aggiorna account e quote.
- Nei progetti con il diario attivo l'agente parte subito dopo l'invio del messaggio: prima ogni turno restava fermo circa 30 secondi prima di iniziare a ragionare.
- Cambiare ruolo dal composer (per esempio da default a smol) è più rapido: Studio non aspetta più l'elenco completo dei modelli disponibili, che richiedeva diversi secondi.
- Trascinando lo slider del thinking Studio invia all'agente solo l'ultimo livello scelto invece di un comando per ogni passo: il livello si aggiorna prima e non rallenta i comandi successivi.
- Con una chat o un terminale aperti su un progetto, pull, sincronizzazione Git, salvataggi, operazioni sui file e cambi di branch non vengono più rifiutati con «occupato da un'automazione attiva» quando nessuna automazione è in esecuzione.
- Anche gli scratchpad mostrano nella barra superiore l'indicatore dell'agente al lavoro, in attesa di risposta o con un lavoro completato, mantenendo l'icona del fantasmino.
- Una compattazione manuale avviata fuori da Studio, ad esempio da un'estensione, compare nella chat come «Compattazione del contesto in corso» e alla fine mostra i token risparmiati; durante la compattazione la sessione risulta occupata (richiede omp 18.13.3 o successivo).
- I prototipi associati a un progetto ricevono il percorso reale e i riferimenti ai suoi file, invece di cercare soltanto nello scaffold vuoto: puoi partire da un progetto mai aperto in Studio senza rispiegare il dominio o avere una chat precedente. (R-LAB-01, R-LAB-07)
- Le notifiche automatiche non mostrano banner mentre lavori in Studio, lasciando visibile il composer; su Windows, aprire un progetto ritira subito le sue notifiche anche senza fare clic sul popup. Badge e indicatori interni restano attivi.
- Laboratorio: approvare il brief non propone più di cambiare modello e non lo cambia; la costruzione continua con il modello che hai scelto, che puoi cambiare tu in qualsiasi momento. (R-LAB-03)
- Attivare o disattivare il prewalk non mostra più due volte lo stesso avviso, nell'etichetta sopra il composer e nella chat: lo stato resta nel pulsante e nella scheda, e in chat compare solo il momento in cui il modello passa davvero. (PRW-006)
- Nella coda globale della Companion un task senza titolo generato mostra «Nuovo task» invece del testo intero, e il titolo viene generato appena salvi il task, senza dover aprire la coda del progetto in Studio.
- Nella card di una domanda della Companion compare solo il testo che l'agente ha scritto dopo la tua ultima risposta, anche se hai già risposto ad altre domande da Studio; il resto della conversazione, risposte alle domande comprese, si apre con «Carica messaggi precedenti» e torna chiuso alla domanda successiva.
- Un task salvato dalla Companion senza indicare ruolo o modello prende il ruolo predefinito dei task con il suo modello, invece di restare senza ruolo.
- Nel popover delle quote, con più account sullo stesso provider, «In uso da» compare solo sull'account che omp usa davvero per ogni sessione, invece che su tutti gli account del provider. La chip della quota riconosce l'account anche durante il primo turno di una sessione nuova e nelle sessioni lunghe, senza prendere l'account di un'altra sessione dello stesso progetto.
- I titoli dei task partono appena salvi il task anche mentre due o più agenti stanno lavorando: prima restavano «in attesa» nell'indicatore Automazioni finché una corsia non si fermava. (AUT-041)
- Le chat non restano più ferme mentre l'agente scrive modifiche grandi con `edit`: omp mandava a Studio l'anteprima intera della modifica a ogni token (decine di MB per un solo file) e ne smaltiva l'arretrato così lentamente che la fine del turno, le risposte ai comandi e l'interruzione arrivavano con ore di ritardo, costringendo a riaprire la chat e scrivere «riprendi». Ora Studio chiede a omp di non inviare quelle anteprime, che non usa.
- Quando una chat finisce, va in errore o esaurisce la quota partono solo le automazioni con quel trigger e su quel progetto: prima partivano tutte le automazioni attive, comprese quelle a calendario o di altri progetti. (AUT-014)

### Removed
- Studio Remote: tolte l'Inbox di tutte le macchine, le schede Inbox, Cronologia e Macchine, la cronologia globale, il riepilogo della flotta su schermo largo, Approva/Rifiuta dalla riga dell'elenco, la vista Dettagli operativi, «Continua corsia» e «Nuova chat su Principale» e la nuova sessione nel ramo. Domande e conferme si rispondono nella chat, subagenti e job sono nella riga dei passaggi, lo storico si apre dentro ogni progetto. Rimozioni confermate il 2026-11-01. (R-REM-01…05, R-REM-09, R-REM-15)
## [1.9.0] - 2026-10-27

### Added
- Apri «Nuovo task» da qualsiasi pannello con Ctrl+Alt+K, indicato anche sui pulsanti di creazione.
- In Companion, «OK» segna come letta la risposta visualizzata e chiude la scheda senza inviare messaggi; una nuova risposta torna da leggere e le domande in attesa restano da rispondere.
- Companion e finestra principale condividono lo stato «da leggere»: rispondere o leggere la risposta in Studio chiude la scheda aperta in Companion, e l'«OK» dato in Companion vale anche in Studio.
- Dalla Companion invia un seguito o un comando direttamente nella conversazione letta, senza trasformarlo in un nuovo task.
- Apri i PDF nell'editor con anteprima locale, cambio pagina e zoom; un documento illeggibile mostra un errore invece di restare su «Caricamento in corso...».
- Ricorda le dimensioni dei pannelli separatamente per progetto e branch Git e per ogni prototipo Lab, anche dopo il riavvio; le finestre più piccole non cancellano le proporzioni preferite.
- Regola i divisori dei pannelli anche da tastiera: frecce per spostamenti di 10 px, Maiusc per 40 px, Home/End per i limiti e Invio per ripristinare la dimensione predefinita.
- I provider Cursor, OpenCode Go e Zen, Tavily, Devin, Z.ai, llama.cpp, LM Studio, Command Code, TokenRouter e xKiro mostrano i propri loghi; le icone sono disponibili anche offline e leggibili nei temi chiaro e scuro.
- Riconosci i provider dai loro loghi nelle quote, nelle impostazioni Modelli AI, nei selettori del composer e dei task e nelle informazioni sui modelli di Studio, Companion e Studio Remote: Claude per Anthropic, ChatGPT per OpenAI e Antigravity per il relativo provider, con un simbolo neutro per gli endpoint personalizzati.
- «Ctrl+Shift+Tab» passa alla corsia successiva del progetto attivo, «Ctrl+Tab» al progetto aperto successivo. Per tornare indietro restano «Ctrl+Alt+←/→».
- Il «+» della riga delle corsie elenca anche i branch Git esistenti («Apri branch»): aprire un branch locale, uno solo sul remoto o uno già in un worktree creato fuori da Studio ne fa una corsia con il nome reale del branch. Integrandola, Studio fa fast-forward o un merge commit (senza squash), rimuove il worktree ed elimina il branch locale; `origin/<branch>` viene eliminato al prossimo push dal pannello Git, mai in automatico. Scartarla rimuove solo il worktree e lascia il branch.
- Il piè di ogni risposta dell'agente mostra i token al secondo della generazione (esclusa l'attesa del primo token), accanto a durata, modello e costo.
- `/compact` e il pulsante «Compatta ora» chiedono come compattare quando il modello legge le immagini: Snapcompact (istantaneo, senza chiamate al modello), Soft o Remote, con una scheda a un clic. Anche `/compact soft|remote|snapcompact` sceglie la modalità direttamente.
- Apri diagrammi Mermaid, SVG e prototipi HTML/TSX dalla chat di Studio Remote in un'anteprima interattiva: affiancata alla conversazione sul desktop, a schermo intero sul telefono.
- I diagrammi Mermaid in chat si ingrandiscono e si proiettano sulla Whiteboard, con pan, zoom ed esportazione in SVG e PNG.
- Le risposte dell'agente possono contenere tabelle con ricerca, ordinamento, paginazione ed export CSV, riquadri di nota e avviso (`> [!NOTE]`, `[!TIP]`, `[!WARNING]`…), metriche, schede, sezioni richiudibili, passi di un piano e confronti prima/dopo.

### Changed
- Companion 2.0 sostituisce la griglia con una lettura centrale e una colonna con domande, risposte da leggere, lavori in corso e coda globale; i progetti fermi restano separati al fondo.
- Nella Companion la scheda centrale si apre solo per una domanda o una risposta da leggere e si chiude a mano o da sola quando la domanda riceve risposta da qualsiasi finestra; i progetti fermi non aprono schede vuote. Le domande hanno uno sfondo neutro, distinguono le domande dell'agente dalle proposte di risposta, offrono sempre «Altro...» e il campo note e mostrano il testo con Intelligent UI, con messaggio intero e messaggi precedenti consultabili.
- Le nuove richieste catturate dalla Companion restano in coda fino all'avvio esplicito, anche nei progetti con auto-avvio attivo; una programmazione scelta esplicitamente continua a essere rispettata.
- Il composer di coda Companion separa progetto, direttive e ruolo in badge rimovibili fuori dal messaggio: Invio va a capo, Ctrl+Invio accoda e le finestre alte almeno 700 px partono da due righe.
- In Companion, il composer di risposta usa la dimensione di testo standard e suggerisce skill, @ e /; tutta la superficie libera del composer mette a fuoco il campo e la conferma di accodamento scompare dopo cinque secondi senza interferire con gli accodamenti successivi.
- In Companion i progetti compaiono col nome completo invece della sigla (badge del composer senza «Coda», Domande, Da leggere, Lavori in corso, coda globale); lo stato del progetto nella coda globale sta accanto al suo nome invece che sotto ogni task; la scheda di lettura e le voci della colonna destra entrano ed escono con un’animazione, anche quando un progetto passa da Lavori in corso a Da leggere o Domande e quando una risposta viene segnata OK.
- La coda Companion raggruppa i task sotto progetti richiudibili, con una linea dal pallino del progetto, titoli in grassetto, stato animato durante la generazione e testo espandibile prima dell'avvio.
- Le card Companion eliminano etichette e pulsanti «+» ridondanti; «Rispondi» fluttua sopra il testo finché il composer non è visibile e le domande mostrano l'ultimo messaggio completo con gli stessi renderer della GUI e lo storico completo espandibile.
- I task in coda spostano modifica e programmazione sotto la maniglia, estendono il contenuto e dividono le azioni di avvio a metà larghezza; i badge distinguono il nome del modello assegnato dal modello della sessione, senza cambiare l'esecuzione.
- La scheda «Nuovo task» mantiene il titolo fino alla generazione, riunisce programmazione e avvio nel menu Salva, rende leggibile Salva, anima la conferma di eliminazione e allinea modello e thinking; Prewalk e contesto editor diventano capsule attivabili su tutta la superficie.
- Prima di passare tra Terminale e GUI con un processo attivo, conferma l'interruzione del lavoro e la possibile perdita dello stato in memoria; Annulla lascia invariata la sessione.
- Nella barra delle corsie il pulsante «+» per una nuova corsia sta subito dopo l'ultima corsia, non più all'estremità destra sopra il pulsante della nuova chat.
- La riga delle corsie è sempre visibile sotto la barra dei progetti, con la sola «Principale» e il «+» se il progetto non ha altre corsie: passando da un progetto all'altro le colonne non saltano più. Le schede delle corsie compaiono e scompaiono con un'animazione.
- Quando l'agente è al lavoro, nelle schede delle corsie l'icona diventa un anello che gira e nella tessera del progetto il punto diventa un anello nella tinta del progetto. L'ambra che respira resta solo per «serve una risposta».
- Stato delle tessere progetto e corsia ridisegnato senza anello sul bordo: «serve una risposta» è un anello ambra che respira attorno al punto del progetto (un segnalino ambra sull'icona nelle corsie), «finito» è lo stesso segno in grigio e fermo. Niente più doppio bordo sporco su macOS.
- Tessere dei progetti: su macOS il bordo spesso dopo il click è sostituito da un filetto sottile.
- L'avviso «dal terzo agente contemporaneo» compare solo quando avvii un task dalla coda: creare o aprire una corsia dal «+» non lo mostra più.
- Cambiando progetto o corsia si dissolve soltanto ciò che è cambiato, senza muovere etichette fisse, composer e terminale: i file nuovi dell'albero, le righe di codice diverse dell'editor, le schede nuove e i messaggi visibili della chat, a cascata in 300 ms.
- La ricerca del pannello FILE non ha più riquadro, sfondo proprio né anello di focus: tutta la fascia sopra l'albero è il campo di ricerca.
- Popover dei ruoli e dei modelli rifinito su composer GUI, Task Editor e Remote: rimosso il testo esplicativo dal menu dei ruoli con visualizzazione completa dei ruoli senza barre di scorrimento su finestre standard e icona del provider accanto a ciascun modello; nel popover dei modelli rimossa la cornice blu dalla ricerca con campo a tutta altezza, sezioni dei provider collassabili con freccia, icona della finestra di contesto ripristinata nella legenda in basso e sezione dei modelli recenti ordinati per utilizzo con priorità nei risultati di ricerca.
- Pulsanti primari ridisegnati: niente più riempimento pieno con bordo scuro all'hover, ma fondo tenue del colore del tema e testo leggibile (Pull/Push della colonna Git, finestra aggiornamenti e tutte le finestre di dialogo).
- La finestra di aggiornamento di Studio mette in primo piano versione e novità in Markdown, senza riquadri annidati; canale compatto, dettagli tecnici richiudibili e azioni semplificate.
- La colonna Git usa una testata compatta e una cronologia senza card: nomi file prioritari, percorsi separati e commit espandibili; le sessioni restano nel pannello Agente.
- Impostazioni → Controllo remoto ridisegnato a card con stato, azioni di copia/apertura e zona pericolosa.
- Rimossa da «Impostazioni → Aspetto» la sezione «Icone & Qualità Visiva»: il controllo delle icone gira ora in automatico (`npm run check:icons --strict`) prima di Nightly e rilascio.
- Gli esempi del comando MCP includono `/mcp reauth` per rinnovare l’autenticazione OAuth di un server senza riavviare la sessione.
- Su touch, Intelligent UI adatta tabelle, schede, metriche e confronti agli schermi stretti, con controlli più facili da premere e diagrammi ingrandibili con le dita.
- Studio e il controllo remoto eliminano codice e risorse obsolete, riducendo le elaborazioni superflue e il contenuto distribuito senza rimuovere funzionalità disponibili.
- La finestra di Studio non si restringe più sotto 1024×640: uscendo per sbaglio dallo schermo intero resta utilizzabile.
- Le sezioni Todo e Subagenti sopra il composer partono chiuse e si aprono e chiudono con un'animazione.

### Fixed
- Aggiornate le librerie dell'interfaccia con vulnerabilità note, compresa quella di PDF.js che permetteva di eseguire codice all'apertura di un PDF malevolo.
- Su Windows salvare impostazioni, coda dei task o configurazione di `omp` non fallisce più se l'antivirus sta esaminando il file in quell'istante.
- In Companion, l'invio di un messaggio di follow-up chiude immediatamente la scheda di risposta senza mostrare una ricevuta disallineata sotto la vecchia risposta dell'agente.
- Domande e completamenti degli altri progetti non sostituiscono la lettura aperta: bozze e scorrimenti restano al loro posto, e un errore di invio non cancella il messaggio.
- OpenAI e OpenAI Codex usano il classico logo ChatGPT, senza riquadro o gradiente Codex.
- OpenRouter mostra il proprio logo ufficiale anziché quello di Cursor.
- Impostazioni → Modelli → Provider: aggiungere un provider avvia subito il login, la chiusura del terminale aggiorna il catalogo modelli, i provider custom hanno validazione e salvataggio senza refresh globale, e la rimozione di un account buggato è immediata con fallback sugli alias storici.
- Impostazioni · Modelli AI: il numero accanto a «Catalogo» coincide con i modelli effettivamente elencati dei provider configurati.
- Nel popover della quota il limite «Claude & GPT (shared)» di Google Antigravity compare una volta sola per finestra, non più duplicato per famiglia; il saldo crediti (es. Command Code) è mostrato come valore, non come barra al 100%.
- La Whiteboard centrale non resta più vuota all'apertura di un diagramma.
- L’Anteprima rapida si aggiorna automaticamente quando l’agente modifica il file o richiama `studio_preview` sullo stesso percorso, senza ricaricare contenuti invariati. Apri anche componenti React JSX/TSX dall’editor; i documenti HTML con doctype minuscolo sono riconosciuti correttamente.
- «Ctrl+Tab» ora cambia progetto anche col cursore nel composer o in un campo di testo, e «Ctrl+Shift+Tab» non cambia più il livello di thinking.
- Nei completamenti del composer, anche nel Companion, le frecce mantengono la voce selezionata invece di riportarla alla prima riga.
- In Studio desktop e Remote, gli anelli di selezione, focus e trascinamento restano dentro i controlli: barre scorrevoli, schede e liste non ne tagliano più i lati.
- Su macOS «Riavvia e installa» riapre Studio da solo dopo l'aggiornamento, senza doverlo avviare a mano.
- Studio Remote aperto dalla schermata Home dell'iPhone: la barra di stato ha un colore pieno invece della sfocatura che copriva titolo e pulsanti della chat, e il composer arriva fino al fondo dello schermo, senza la fascia vuota sotto e con la tastiera aperta.
- Su iPhone le domande lunghe scorrono fino ai pulsanti di risposta; chat e finestre rispettano tastiera, barre del browser e aree sicure, anche in orizzontale.
- La build del relay include le dipendenze e i tipi necessari ai diagrammi della chat e torna a superare il controllo della PWA.
## [1.8.0] - 2026-10-20

### Added
- In Studio Remote, l’Inbox riunisce le conversazioni di tutte le macchine: filtra per macchina e raggruppa per urgenza o progetto, con elenco e chat affiancati sul desktop e navigazione a tutto schermo sul telefono.
- Consulta lo storico delle conversazioni da web in sola lettura, con ricerca e paginazione, senza interrompere o sostituire la sessione attiva.
- Avvia una nuova chat scegliendo progetto e destinazione: Principale, corsia esistente o nuovo worktree isolato; interrompere una corsia occupata richiede conferma.
- Apri i dettagli della chat remota per seguire avanzamento, subagenti e job osservati e gestire la coda del progetto, distinta dai messaggi successivi della conversazione.
- I risultati «da vedere» si sincronizzano tra Studio e i browser remoti: leggere una risposta visibile la segna letta sugli altri dispositivi, senza consumare un risultato più recente.
- Nella chat remota alleghi file e immagini dal selettore, dagli appunti o trascinandoli nel prompt, anche per correzioni e messaggi successivi mentre l'agente lavora. I file arrivano sulla macchina della corsia; se l'invio fallisce, testo e allegati restano nel composer.
- Controllo remoto (spento per default): in Impostazioni > Controllo remoto abbini Studio a un relay che ospiti sul tuo server e, dal telefono o da qualsiasi browser, segui progetti, corsie, domande dell'agente, code e quote, account per account, di tutte le tue macchine, ciascuna col suo nome. Dalla PWA del relay rispondi alle domande, avvii i task in coda dopo averne letto il prompt e gestisci i blocchi di quota. Nessuna macchina apre porte: Studio si collega in uscita. Quando un dispositivo è collegato, la barra superiore lo mostra. Il relay, con la guida per installarlo, è nella cartella `relay/`.
- Dal controllo remoto ora segui dal vivo la chat di ogni corsia, scrivi all'agente (anche mentre lavora, come correzione o come messaggio successivo) e lo fermi con Stop; crei, modifichi, programmi, sposti ed elimini i task in coda; apri le cartelle dei progetti e ne crei di nuovi, anche con il repository GitHub. Le notifiche push ti avvisano quando un agente fa una domanda, finisce o resta senza quota, sempre col nome della macchina; su iPhone servono iOS 16.4 o successivo e la PWA aggiunta alla schermata Home. In Studio «Altre macchine» apre la PWA del tuo relay in una finestra a parte, senza accesso a Studio: la prima volta la abbini come un dispositivo.
- La PWA del controllo remoto ha ora la grafica di Studio, con i colori del tema che usi in Studio, chiaro o scuro. La chat di una corsia si apre a tutto schermo con gli stessi elementi della chat GUI: ragionamento ripiegabile, gruppi di strumenti con diff delle modifiche e output dei comandi, todo, tabelle e blocchi di codice copiabili, piè di turno con durata e modello. Il composer è quello di Studio, con correzione o messaggio successivo mentre l'agente lavora e Stop, e una domanda dell'agente prende il posto del composer. Sullo schermo largo l'elenco delle macchine resta a sinistra e la chat a destra.
- Nella chat remota (PWA) puoi ora avviare una nuova sessione con il pulsante «Nuova chat» nell'intestazione (o digitando `/new`/`/clear` nel composer) quando l'agente è fermo; cambiare ruolo, modello e livello di ragionamento della corsia direttamente dai chip del composer con i selettori dedicati; e vedere l'anteprima di comandi e skill digitando `/` nel composer, con completamento automatico da tastiera e da tocco.
- Reset di rate limit salvati per Codex e Claude (`omp` 18.9.0) nel popover quote e consumi: conteggio dei reset disponibili, conto alla rovescia di scadenza, evidenza di quelli in scadenza e stato di `autoRedeem` per account; una card dedicata chiede conferma esplicita prima di riscattarne uno quando si raggiunge un limite o la scadenza si avvicina.
- Impostazioni > Modelli > Ruoli: selettore «Attivazione riserve» (`retry.fallbackOn`: `any`, `usage-limit`, `except-usage-limit`) per limitare il passaggio ai modelli di riserva ai soli errori di quota o a quelli non di quota, ed editor dei «File di contesto aggiuntivi» (`contextFiles.extra`, ad esempio `AGENTS.local.md`) caricati insieme ad `AGENTS.md`.
- Impostazioni > Comandi con anteprima a fake composer fedele e palette inferiore: la barra del composer e la riga di stato si personalizzano trascinando i comandi direttamente nel composer finto (o rimuovendoli con × o trascinandoli fuori), con la tavolozza dei comandi disponibili posizionata sotto. Le modifiche al layout si applicano dal vivo sia nell'anteprima sia nel composer reale con animazioni flip e scale. I comandi fissati di default aggiunti nelle release recenti («A margine» /btw, «Modalità Piano» /plan) entrano nel catalogo personalizzabile invece di essere elementi fissi del guscio.
- Allineamento visivo completo di tutte le schede del centro Impostazioni: la scheda Doctor adotta la stessa struttura a sezioni, schede e righe delle altre schede con padding standard e senza disallineamenti di layout; aggiunti pulsanti di ripristino predefiniti dove mancanti.
- Heads up di fine turno: quando in un turno lungo succede qualcosa che rischi di perderti (un test fallito e non rieseguito, una modifica a dipendenze, migrazioni o CI, un `git push`, una domanda scaduta senza risposta, una scelta fatta dall'agente al posto tuo), prima del piè di turno compare una piccola card con una sola frase. Il clic sulla frase porta al punto del turno, la X la segna come vista. La stessa frase compare nella card del progetto della companion e nella notifica di sistema. La scrive l'agente con un nuovo tool, oppure, se tace, la riassume il modello smol dai fatti del turno; se non c'è niente da segnalare non compare nulla.
- «Dirama da qui» e «Modifica e riprova» nel menu «…» di ogni tuo messaggio nella chat (anche con il tasto destro): aprono una nuova sessione con la conversazione fino a prima di quel messaggio, e con «Modifica e riprova» il testo torna nel composer per correggerlo e reinviarlo. Sotto ogni risposta conclusa «Dirama da qui» apre una nuova sessione che finisce con quel turno. La sessione di partenza resta intatta nell'elenco sessioni.
- Ripetizione (`/loop`) nella chat: la pillola «Ripeti» nel composer, o `/loop`, trasforma il composer in modalità ripetizione con pillole a tendina per il limite (giri o tempo), la condizione di stop (finché un comando riesce o fallisce, con «Prova ora») e cosa fare tra un giro e l'altro (continuare, compattare o ripartire da una sessione nuova). Avviata, il composer diventa il pannello di controllo: barra a segmenti per giro, contatore, ultimo controllo, «Pausa» che scatta a fine giro, «Riprendi» e «Stop» immediato. I giri finiti si ripiegano in una riga nel transcript, con l'esito del controllo e la durata. `/loop 6 --until 'npm test' …` scritto nel composer parte subito, con la stessa sintassi del Terminale. Una ripetizione in pausa sopravvive alla ripresa della sessione, e finché è attiva la coda dei task non avvia nulla su quella chat.
- Obiettivo guidato nella chat: con «Obiettivo» nel composer, `/guided-goal [idea]` o `/goal`, Studio fissa l'obiettivo con cinque domande una alla volta (criteri, verifica, tetto, confini, stop) a cui rispondi da una scheda a scelte al posto del composer, oppure scrivendo la tua risposta. Una striscia in cima mostra i cinque campi che si riempiono; un criterio vago come «più veloce» senza soglia viene segnalato. Alla fine la bozza arriva come card nella chat, modificabile, e «Avvia obiettivo» resta spento finché ci sono problemi o manca il tetto. Avviato, l'obiettivo vive in un banner fisso in cima alla chat con tentativi, budget di token, tempo e Pausa, Riprendi e Stop; al tetto di tentativi si mette in pausa da solo. Con l'agente disponibile domande e risposte proposte si adattano al progetto.
- `/goal pause`, `/goal resume`, `/goal drop`, `/goal show` e `/goal <obiettivo>` funzionano nella chat GUI invece di arrivare al modello come testo.
- Pannello «Rami» (`/tree`, o fissato nel composer): l'albero della sessione aperta con un nodo per ogni tuo messaggio, il ramo attivo evidenziato e i rami alternativi rientrati dove si staccano. Un clic su un ramo lo apre come nuova sessione fino al suo ultimo messaggio; dal menu di un nodo puoi anche diramare da prima del messaggio o riprovarlo.
- Le righe di stato e i piccoli pannelli che le estensioni di `omp` mostrano nel terminale ora compaiono anche nella chat: lo stato come voce della riga sotto il composer, i pannelli di testo sopra o sotto il composer, con i colori ridotti a quelli del tema.
- Nel piè di ogni turno che ha modificato file compare il bilancio `+N −M` delle righe aggiunte e rimosse; un clic apre il confronto del primo file modificato.
- Quando l'agente ha risposto ma lavora ancora in background (subagenti asincroni, comandi in background, messaggi in coda), la riga sotto il composer lo dice con «in background».
- Coda che parte al reset della quota: l'orologio su ogni task in coda (e nella schermata del task) lo programma «Al reset della quota», «Non prima delle 19:00» o a un orario scelto. Il task parte da solo al momento giusto anche con l'avvio automatico spento, se Studio è aperto; l'orario del reset si rilegge di continuo dai limiti d'uso di `omp`. In coda una chip con l'orologio dice quando parte e quanto manca, la Companion mostra l'orario sulla riga e la chip della quota conta i task in attesa.
- Quando una sessione si ferma per quota esaurita, accanto a «Passa a…» c'è «Aspetta il prossimo reset»: la sessione torna in testa alla coda e riprende da sola al reset, con lo stesso lavoro.
- Se un reset o un orario programmato passa mentre Studio è chiuso, all'apertura i task non partono da soli: un riquadro chiede se avviarli ora o lasciarli in coda.
- `/tasks` e il tool `project_tasks` mostrano la programmazione (`[al reset]`, `[dopo 19:00]`) e il tool la accetta, così l'agente può mettere un task «al reset»; Invio in `/tasks` avvia subito un task programmato e ne toglie la programmazione.
- Modalità Piano nella chat GUI: `/plan` (anche con il testo della richiesta), la pillola «Piano» nel composer o `Alt+Maiusc+P` (`Ctrl+Opzione+Maiusc+P` su Mac). L'agente esplora in sola lettura, scrive il piano e te lo propone in una card a sezioni dove puoi commentare, modificare o eliminare ogni parte e chiedere modifiche. Con «Approva ed esegui» (`Ctrl+Invio`) scegli come eseguirlo (tasti `1`–`4`): nuova sessione pulita, nuova corsia con un worktree separato, compattazione o contesto completo, con il ruolo che preferisci; Studio salva una copia in `.omp/plans/` e mostra ogni passo del passaggio. «Salva ed esci» conserva il piano senza eseguirlo e `/plan-review` riapre la revisione. Nel Terminale resta il `/plan` di `omp`; il Laboratorio non ha il Piano.
- Domande a margine nella chat GUI (`/btw`): il pulsante «A margine» nel composer, `Ctrl+B` o `/btw <domanda>` aprono un riquadro sopra il composer dove fai una domanda veloce sulla sessione mentre l'agente continua a lavorare. Risponde il modello senza strumenti, la risposta scorre nel riquadro e non entra nella conversazione. Gli approfondimenti si scrivono nello stesso campo, lo «Storico» (condiviso con il `/btw` del terminale) riapre gli argomenti precedenti, `Esc` chiude lasciando una riga nel vassoio con «Apri», e «Usa nel messaggio» mette domanda e risposta nel composer come citazione, che entra nel contesto solo se invii. Richiede `omp` 18.6.3 o successivo: con una versione precedente il pulsante non compare e `/btw` spiega come aggiornare.
- Diario di bordo del progetto: l'agente tiene da solo un diario mensile e cinque documenti (scopo, uso, decisioni, storia, domande aperte) e li aggiorna a fine lavoro citando la sessione o il commit da cui viene ogni riga, senza chiederti conferme. Di default stanno in `docs/diario` e `docs/progetto` e si versionano con il progetto; per ogni progetto puoi tenerli fuori da git. Se il progetto ha già documentazione, l'agente la usa al posto di crearne una copia. Le righe che correggi a mano non vengono riscritte senza dirtelo.
- Nuova scheda «Progetto» nel pannello Agente: documenti e ultime voci del diario, apertura nell'editor e «Chiedi al diario», una risposta rapida con le fonti che non crea sessioni. Il pulsante «Inizializza il diario» legge documentazione, storia git e sessioni passate; su un progetto nuovo l'agente ti fa qualche domanda, una alla volta.
- Comando `/diario` in chat: `/diario init`, `/diario aggiorna`, `/diario locale` o `repo` per spostare i file fuori o dentro git, `/diario <domanda>` per interrogarlo. Nel contesto di ogni turno il diario occupa una sola riga; il resto si legge quando serve.
- Laboratorio: «Indica e disegna» al posto di «Seleziona». Con **Punta** (`Alt+I`) clicchi un elemento dell'anteprima, con Maiusc+clic ne aggiungi altri alla stessa nota; con **Riquadro** trascini un'area e Studio raccoglie gli elementi al suo interno, raggruppati per componente e riga di codice. Ogni selezione ha un numero e una nota facoltativa e finisce in una coda sopra il composer. All'invio l'agente riceve, per ogni elemento, file e riga del JSX che l'ha creato, componente, selettore, classi e testo, più un solo fotogramma dell'anteprima con i riquadri numerati. Le note restano agganciate dopo ogni modifica del prototipo; se l'elemento sparisce la nota diventa «superata». La cattura funziona su Windows, macOS e Linux; se non riesce si invia solo il testo, con un avviso.
- L'agente gestisce le corsie da solo, con una card in chat per ogni gesto: apre una corsia worktree o un prototipo del Laboratorio con un obiettivo, ti dice a che punto sono (in corso, finita, bloccata, in coda) con i file toccati, legge il riassunto lasciato dall'agente della corsia, integra, chiude, scarta e consegna un prototipo alla Principale. Non usa mai git per farlo: lo fa Studio, con gli stessi passaggi dei pulsanti. Oltre il limite di agenti simultanei la richiesta va in coda e parte appena si libera un posto.
- Prima di un'operazione rischiosa l'agente ti chiede «Operazione pericolosa, facciamo worktree?» con due pulsanti, «No, resta su main» e «Crea nuovo worktree»: aspetta la tua scelta e non crea mai corsie a tua insaputa.
- L'agente di una corsia, anche del Laboratorio, segnala quando ha finito e lascia un riassunto; la corsia diventa pronta per la revisione e la Principale lo legge senza aprirla.
- Registro di Studio sempre attivo (`studio.log` nella cartella dei log, con la porzione precedente in `studio.prev.log`, che sopravvive al riavvio dopo un blocco): avvii e uscite, finestre e fuoco, cambi di progetto, aperture e uscite delle sessioni `omp`, avvisi mostrati in chat, aggiornamenti, errori JavaScript e `console`, panic del backend, compiti lunghi del thread dell'interfaccia. Quando l'interfaccia smette di aggiornarsi, o quando clicchi più volte nello stesso punto o scrivi senza che un campo riceva i tasti, Studio annota cosa c'è sotto il puntatore, chi ha il fuoco, quali dialoghi sono aperti e lo stato del progetto attivo. Se l'interfaccia si blocca per un aggiornamento che si ripete all'infinito, il registro riporta anche quale parte del codice lo stava ripetendo. Si apre da Impostazioni > Doctor > «Apri cartella dei log».

### Changed
- Il Laboratorio prototipi esce da alpha ed è sempre disponibile: crei e riapri prototipi dai progetti o dal menu Scratchpad, e `Ctrl+Alt+P` apre un nuovo prototipo libero senza attivare opzioni nelle Impostazioni.
- Barra inferiore rifinita con bordo superiore definito, spaziatura curata e separatore visivo; badge di aggiornamento per Studio e OMP con pillole semantiche traslucide e pulsazione discreta in presenza di novità; comparsa e scomparsa fluide di badge e indicatori di caricamento senza scatti nel layout dei pulsanti.
- Nella chat remota su telefono il selettore modello è più ampio, con righe comode da toccare, ricerca in basso e thinking sempre visibile: scorre solo l'elenco dei modelli e la tastiera non si apre da sola.
- Sul telefono modello e livello di ragionamento condividono un solo chip «modello · livello», senza icone: il popover riunisce la selezione del modello e, sotto un divisore, lo slider del ragionamento.
- Nella chat remota scegli correzione o messaggio successivo dal menu accanto al pulsante Invio, come nella GUI, senza lo switch che occupava la barra del composer.
- Il composer remoto usa i componenti reali della GUI: editor con badge e gestione IME, ruoli, ricerca e popover dei modelli con le loro capacità, slider del ragionamento limitato ai livelli supportati e miniature degli allegati. La finestra di contesto resta visibile anche sul telefono e apre lo stesso pannello di consumi, cache e compattazione manuale; ragionamento, Markdown, codice, diff, output e piè di turno della chat condividono i renderer di Studio invece di mantenerne copie separate.
- Il pannello del contesto mette in evidenza la cache del prossimo invio: età dell'ultima chiamata, quota di input letta dalla cache e validità stimata quando omp comunica la durata, anche nelle chat riprese. Il riscaldamento resta sempre visibile con impostazione e ultimo tentativo osservato; la compattazione resta manuale e spiega perché la scadenza della cache, da sola, non garantisce risparmio.
- Le schede dei risultati in background, il cassetto del subagente e le viste dei tool `task`, `job` e `hub` leggono i metadati strutturati dei job asincroni di `omp` 18.9.0 (stato nativo e identità del subagente figlio): ogni job si collega al transcript del subagente anche quando l'ID ha un suffisso anti-collisione o manca l'envelope `<task-result>`.
- Meno processi in background: lo stato Git della barra superiore si legge con un solo comando `git` invece di cinque, i controlli di Git e dei limiti d'uso rallentano quando Studio non è in primo piano e si fermano quando è ridotto a icona, e la ricerca di `omp`, `gh` e VS Code non avvia più processi esterni. Su Windows con l'antivirus attivo la differenza si sente di più.
- Avvio più rapido: `omp --version` viene eseguito una sola volta, il controllo degli aggiornamenti di `omp` parte dopo l'apertura delle sessioni, e l'editor e i diagrammi si caricano solo quando servono invece che all'apertura della finestra.
- Chat più fluida nelle risposte lunghe: testo e blocchi di codice si aggiornano invece di essere ricreati a ogni token, la colorazione del codice segue lo streaming senza rincorrerlo, e un output molto lungo di un tool non blocca più l'interfaccia (oltre 2 MB o 20.000 righe ne mostra l'inizio con un avviso).
- Le chat dei progetti non visibili non vengono più ridisegnate, i terminali ricevono l'output a blocchi e l'anello di attenzione che respira non impegna più la CPU.
- Le operazioni Git e le ricerche nei file non rallentano più le altre richieste dell'interfaccia.
- Il registro diagnostico del fuoco (`focus-trace.log`) non viene più scritto se non lo si attiva.
- L'obiettivo della sessione non sta più nel vassoio sopra il composer: è il banner in cima alla chat.
- Con un obiettivo attivo, o in definizione, l'avvio automatico della coda considera la chat occupata anche tra un tentativo e l'altro.
- `/tree` nella chat GUI apre il pannello «Rami», come il `/tree` di `omp`, invece dell'elenco sessioni: l'elenco resta su `/sessions` e `/resume`.
- `/btw` scritto nella chat GUI non arriva più al modello principale come testo normale: lo gestisce Studio con il riquadro «A margine».
- Quando l'agente integra una corsia e ci sono conflitti, non prova più a risolverli: la corsia passa a te con l'elenco dei file e si apre la revisione. Un merge pulito si integra da solo come prima.
- Se chiedi all'agente di scartare una corsia con lavoro mai integrato, o un prototipo, Studio non cancella nulla e ti chiede conferma nella sua finestra.
- L'esito dei comandi di `omp` (per esempio `/computer`) compare nell'etichetta sopra il composer, come quello dei comandi di Studio, invece che come avviso «[comando]» nella chat.
- Le anteprime delle domande dell'agente stanno su un tabellone sopra la scheda, a tutta larghezza, invece che in una colonna accanto alle risposte. Il tabellone è in negativo rispetto al tema (scuro sui temi chiari, chiaro su quelli scuri) con l'accento del tema; mostra l'opzione scelta e, passando a un'altra, girano solo i caratteri che cambiano, come le palette di un tabellone delle partenze. L'occhio su ogni risposta mostra il suo disegno senza sceglierla; il disegno non va più a capo e si rimpicciolisce fino a stare nella larghezza, con «100%» per vederlo a dimensione reale.

### Fixed
- Studio non si blocca più quando una chat termina con un risultato ancora da leggere: il ritorno del fuoco o il cambio scheda non entrano più in conflitto con lo stato di lettura della risposta.
- La chat continua ad aggiornarsi dopo ogni giro di strumenti dello stesso lavoro: i messaggi e le chiamate successive non vengono più scartati mentre Studio mostra «In esecuzione».
- Allineate le asserzioni dei test unitari della finestra «Altre macchine» al parametro di lingua (?lang=it).
- A fine lavoro la chat GUI ripristina correttamente lo stato del composer e dell'invio: risolta una race condition nella sincronizzazione con omp che lasciava la sessione in streaming, ripristinati l'ascolto completo degli eventi di digitazione nel contenteditable ed eliminata la sovrapposizione visiva del testo con il placeholder.
- Nelle Impostazioni Modelli, l'apertura tramite navigazione o scorciatoia e il salvataggio di un provider personalizzato non cancellano più i provider custom già salvati in `models.json` e `models.yml`.
- Il menu contestuale tematizzato non intercetta più i click destri dentro i dialoghi modali, ripristinando il taglia/copia/incolla nativo ed evitando la chiusura accidentale del dialogo per click-through sul velo.
- L'invio di un messaggio dopo un'uscita inaspettata o un crash del processo `omp` riavvia automaticamente la sessione invece di accodare il testo a vuoto nel composer svuotato.
- Nella PWA di controllo remoto l'intestazione e la barra del composer rispettano le safe area di iOS per evitare sovrapposizioni con notch, Dynamic Island e barra di navigazione Home.
- Toccando le notifiche push di domande dell'agente o blocchi di quota sul telefono si viene portati direttamente alla chat della corsia corrispondente.
- Il ricaricamento di una pagina di sessione storica nel controllo remoto attende la connessione del WebSocket prima di richiedere lo storico, evitando errori permanenti al reload.
- Le notifiche push urgenti (domande dell'agente e blocchi quota) non vengono più scartate dal limitatore di frequenza dopo una notifica di fine turno.
- Alla disconnessione del WebSocket del controllo remoto i comandi pendenti vengono rigettati immediatamente, senza bloccare l'interfaccia per 30 secondi.
- I trasferimenti di allegati da 50 MiB rinnovano la scadenza a ogni blocco ricevuto, prevenendo fallimenti su connessioni mobili o lente.
- I fogli modali del controllo remoto (Impostazioni, Progetto, Nuovo task, Dettaglio task, Codici) si chiudono correttamente alla pressione del tasto Escape.
- Risolto il flicker dello stato di progetto «finito» tra i turni intermedi dello stesso run e ripulito lo stato delle sessioni GUI chiuse per evitare disallineamenti con il terminale.
- In caso di chiusura imprevista del processo agente su macOS e Linux, l'intero albero dei processi figli viene terminato, prevenendo processi orfani o porte di rete bloccate.
- Il ripristino dei valori predefiniti della sezione Generale salva subito la modalità di cache warming in `config.yml`.
- I comandi nativi del controllo remoto gestiscono in sicurezza l'eventuale assenza della configurazione senza mandare in panic il backend Rust.
- Il composer e le notifiche di Studio non mostrano più errori di compilazione e tipi Svelte 5 dopo il passaggio delle definizioni nei blocchi `<script module>`.
- Il composer della chat remota usa testo di almeno 16 px sui telefoni e sui dispositivi touch per evitare lo zoom automatico quando inizi a scrivere, senza disabilitare lo zoom manuale.
- «Nuova chat» nel controllo remoto resta disponibile anche se l'agente risulta ancora occupato: dopo una conferma interrompe l'esecuzione precedente e apre una nuova conversazione, senza restare bloccato da uno stato di esecuzione obsoleto.
- Nella PWA del controllo remoto le domande multiple dell'agente si rispondono una alla volta, con gli step e il riepilogo prima dell'invio come in Studio; le scelte fatte non si azzerano più a ogni aggiornamento della macchina.
- La chat remota e le card delle domande non mostrano più il contesto che Studio aggiunge al prompt per il modello (`[Source Hints]`, `[Git Context]`, `[Editor Context]`): si vede solo il testo che hai scritto. Lo stesso vale per i messaggi recenti nella Companion.
- La chat remota raggruppa di nuovo le chiamate ai tool di un passo di lavoro in un solo gruppo, come in Studio, invece di mostrare una fila di gruppi da «1 chiamata».
- «Altre macchine» non blocca più Studio all'apertura della finestra (macOS e Windows).
- Riprendere una sessione dall'elenco Sessioni della chat GUI la apre davvero: prima Studio, mentre chiudeva la sessione corrente, ne riavviava una nuova e la ripresa scelta veniva ignorata senza avvisi. Vale anche per il «Riprova» di un task fermato da un limite di quota.
- La ripartizione del contesto si carica anche dal controllo nella riga di stato e non scompare quando le stime per categoria differiscono dal totale del provider; caricamento, errore e dettaglio non disponibile sono espliciti, con «Riprova».
- L'avvio automatico della coda non fa più partire i task uno dopo l'altro: aspetta che l'agente sia fermo davvero (non solo in pausa fra un tool e l'altro, durante un nuovo tentativo o una compattazione, o subito dopo aver ricevuto il task precedente), che non ci siano messaggi in coda in `omp`, e che la quiete duri qualche secondo; prima di partire ricontrolla lo stato con `omp`. Nel terminale aspetta che `omp` abbia davvero iniziato il task appena inviato.
- La notifica «ha finito» e l'avvio automatico del task successivo aspettano che l'agente abbia finito davvero, anche il lavoro in background, invece di scattare alla prima risposta (richiede `omp` 18.8; con versioni precedenti resta il comportamento di prima).
- Un errore del provider a fine turno (per esempio un sovraccarico o un limite) ora compare in chat con provider, codice HTTP e l'indicazione se si può riprovare.
- Gli avvisi delle estensioni mantengono il loro livello (avviso, errore) invece di comparire sempre come informazione.
- I suggerimenti di risposta sopra il composer non compaiono più alla prima apertura della chat, con la schermata iniziale: appaiono solo dopo che l'agente ha risposto.
- Studio non consuma più CPU di continuo a riposo: per ogni sessione senza un account fissato la ricerca dell'account si ripeteva senza sosta scorrendo tutte le sessioni su disco (oltre il 150% di CPU su Mac).
- Un obiettivo creato nella chat GUI prosegue da solo un tentativo dopo l'altro, come nel terminale: prima si fermava dopo il primo turno.
- `/fork` nella chat GUI copia davvero la sessione, cronologia e artefatti compresi, e prosegue sulla copia: prima apriva una chat vuota. Se l'agente sta lavorando o aspetta una risposta, Studio lo dice e lascia tutto com'era.
- Un errore in un pannello (editor, chat o barra laterale) non blocca più tutta l'interfaccia di Studio: il pannello mostra l'errore con «Riprova», mentre il resto dell'app e gli agenti continuano a funzionare. Prima Studio restava disegnato ma non rispondeva più a clic e tasti, e bisognava riavviarlo.
- Aprire un file dall'editor dopo un'apertura fallita, o dopo un cambio di disposizione senza file aperto, non manda più in errore l'editor bloccando Studio.
- I link ai file nei messaggi dell'agente aprono anche i file con caratteri speciali nel nome (per esempio parentesi quadre o spazi), invece di cercare il nome codificato come URL e non trovarlo.
## [1.7.2] - 2026-10-07

### Fixed
- La 1.7.1 non è stata pubblicata per un errore nella compilazione degli installer: la 1.7.2 contiene le stesse novità.
## [1.7.1] - 2026-10-07

### Added
- Quando l'agente scrive un file SVG lo vedi come immagine, e un file Mermaid (`.mmd`, `.mermaid`) come diagramma, subito sotto il gruppo di chiamate: l'anteprima resta visibile anche con l'elenco compresso e segue il tema.
- Riga di stato sotto il composer: modalità rapida e lenta (si accende una alla volta), prewalk e limite d'uso dell'account (corsia lenta o margine di chiusura, con l'orario di reset), con il costo della sessione a destra. Compare solo quello che si può usare: rapida e lenta solo se il modello le supporta, prewalk solo se `@smol` è configurato e il ruolo attivo non è già smol. L'esito dell'ultimo riscaldamento della cache dei prompt sta nel pannello del contesto, e un pallino sull'anello segnala quando è in corso.
- Se c'è un obiettivo (`/goal`), il vassoio sopra il composer lo mostra con stato, token usati, budget e tempo, con Pausa, Riprendi ed Elimina.
- Ogni subagente in esecuzione si può fermare da solo, dal vassoio o dal pannello del suo transcript, senza interrompere la sessione; dal pannello gli si può anche scrivere un messaggio.
- Il costo della sessione comprende anche quanto spendono i subagenti, con la ripartizione «Sessione · Subagenti» nel pannello del contesto e nel tooltip del costo nella riga di stato.
- Impostazione «Riscaldamento cache» (Impostazioni → Generale): disattivato, solo durante l'esecuzione o anche tra un turno e l'altro; vale per tutte le sessioni, anche quelle già aperte.

### Changed
- La coda dei messaggi è quella di `omp`: steer e seguiti in attesa compaiono come chip modificabili, eliminabili o da inviare subito come steer; lo Stop riporta nel composer, accanto a quello che stai scrivendo, i messaggi ancora in coda con i loro allegati. `Alt+↑` a composer vuoto riprende l'ultimo messaggio in coda.
- Le domande dell'agente arrivano tutte insieme e partono con una sola risposta; se `omp` ritira una domanda scaduta, la scheda si chiude con un avviso.
- Rimuovere un account dalle Impostazioni passa da `omp` quando c'è una sessione aperta, così la sessione smette subito di usarlo; se resta un'altra credenziale valida (per esempio una variabile d'ambiente) viene indicata.

### Fixed
- Riprendere una sessione il cui modello non è più disponibile non chiude più la chat con un errore: Studio la riapre con il modello del ruolo predefinito e lo segnala, oppure permette di sceglierne un altro.
- Se la stessa sessione è aperta anche in un terminale, `omp` prosegue in un nuovo file: Studio lo segue, lo segnala e la riapre da lì, con il suo titolo.
- I suggerimenti di prompt stanno sopra il vassoio di todo, subagenti e coda, che resta attaccato al composer, e occupano una sola riga: quelli che non entrano si raggiungono scorrendo con la rotella.
## [1.7.0] - 2026-10-07

### Added
- Corsie di lavoro isolate sullo stesso repository: un secondo agente lavora in un worktree fratello sul branch `omp/lane-*`, con la sua conversazione, mentre Principale resta il tuo albero. La riga delle corsie compare sotto la barra dei progetti solo quando, oltre a Principale, c'è almeno un'altra corsia; il «+» crea worktree e riapre le corsie chiuse, e lo stesso si fa dal popover del progetto. Cambiare corsia riallinea file, Git, editor e agente; una domanda in una corsia che non stai guardando non ruba il fuoco ma fa pulsare la sua scheda. Le cartelle `bin`, `obj`, `.vs`, `packages` e `node_modules` non vengono copiate; i file locali che servono ad avviare il progetto (`Parametri.ini`, `.env`) si copiano solo dopo una conferma e non finiscono mai nei commit della corsia.
- Avvio dei task in corsia: il clic su un task in coda parte su Principale se è libera; se sta lavorando Studio propone una corsia isolata (o «Forza in …» nella corsia aperta), e Maiusc+clic la apre senza domanda. L'avvio automatico tiene al massimo una corsia aperta da sé e, dal terzo agente contemporaneo, un avviso elenca modelli e processi già in esecuzione.
- «Revisiona e integra»: diff verso il branch di destinazione con righe aggiunte e tolte e comandi davvero eseguiti, poi un solo clic porta sul branch un commit squash, chiude la sessione della corsia, rimuove worktree e branch. La stessa procedura è disponibile all'agente con il tool `studio_lane_integrate`; in chat una card riepiloga commit e file con «Annulla integrazione», che riporta il branch dov'era e conserva il lavoro in `omp/restored-<corsia>`. Modifiche non salvate su altri file del branch principale restano intatte; se toccano gli stessi file o l'agente principale sta lavorando l'integrazione va in coda e riparte da sola; un conflitto torna all'agente della corsia e, dopo la risoluzione, serve un clic di conferma anche dopo un riavvio. L'integrazione si ferma invece di sovrascrivere file ignorati del progetto (per esempio `secret.json`) e, se si interrompe a metà, rimette a posto anche i file. Richiede Git 2.38 o successivo.
- Chiusura ed eliminazione delle corsie: la X chiude senza perdere nulla (worktree e branch restano e si riaprono dal «+» o dal popover), «Elimina worktree…» li rimuove dopo una conferma che dice quanti commit e file mai integrati andranno persi. Una corsia rimasta a metà pulizia si ripulisce al tentativo successivo, una rimasta «in integrazione» dopo una chiusura di Studio torna rivedibile al riavvio, e su Windows la cartella si cancella solo dopo che i processi della corsia sono davvero usciti.
- Le corsie prendono un nome breve al primo messaggio (l'area toccata, senza ripetere nomi già usati); doppio clic o tasto destro › Rinomina per sceglierlo a mano. I worktree riprendono l'ultima chat all'apertura, disattivabile con «Riprendi ultima chat».
- Integrazione con GitHub tramite GitHub CLI (`gh`) o Personal Access Token. Nel selettore dei progetti (`+`) le cartelle mostrano il repository collegato e una sezione elenca i repository remoti da clonare e aprire con un clic; schede e pannello Git mostrano commit in uscita e in arrivo, Pull, Push e Sincronizza ed esito delle GitHub Actions (aggiornato al massimo una volta al minuto, con il pannello Git visibile). Pull e Sincronizza mettono da parte e riapplicano le modifiche locali con l'autostash di git: in caso di conflitto l'operazione si annulla lasciandole intatte, e Sincronizza non fa il push se il pull non è riuscito. Nuova sezione GitHub nelle Impostazioni e nel setup iniziale; su macOS `gh` installata con Homebrew viene trovata anche avviando Studio dal Finder.
- Nuovo progetto vuoto dal «+» della barra superiore: Studio crea la cartella con `git init` e, se GitHub è collegato, anche il repository pubblico o privato già collegato come `origin`.
- Controllo automatico dei remoti dei progetti Git all'apertura e ogni 5 minuti: la scheda mostra i commit in arrivo e il popover offre anteprima e pull rapido solo con albero pulito e fast-forward. Si disattiva con Auto-fetch nelle Impostazioni.
- Studio Doctor (Impostazioni, `Ctrl+Alt+D` o `/doctor`): controlla in meno di un secondo `omp`, Git e Git Bash, terminale, database locali e raggiungibilità dei provider AI (anche quelli personalizzati, sul loro indirizzo), avvisa se Git è troppo vecchio per integrare le corsie e copia un report anonimizzato da incollare in una segnalazione.
- Chat grafica rinnovata: testo che si rivela a frasi (sfocatura, flusso o finale), vassoio sopra il composer con todo, subagenti e coda dei messaggi modificabile prima dell'invio, composer a badge per `@file` e comandi `/`, allegati anche video e documenti. Le domande dell'agente hanno una scheda propria, che si compone mentre il modello scrive, con schede per domanda, «Consigliata» in verde, nota libera e «Decidi tu»; ridotta a icona conserva le risposte già date, e dopo l'invio in chat resta un riepilogo compatto.
- Trascina file e cartelle dal sistema nella chat: diventano menzioni `@` con il nome, il percorso completo compare passandoci sopra e all'agente arriva il percorso, senza copie né limiti di dimensione. Le immagini fino a 5 MB si allegano anche come anteprima. Il pulsante allega apre il selettore di file e cartelle.
- Menzioni `@file` nel composer, nell'editor dei task e nella Companion, con ricerca fuzzy che privilegia file aperti e modificati; nelle bolle e nelle anteprime dei task ogni menzione è un tag che apre il file con un clic. `/` dopo uno spazio apre la palette dei comandi anche a metà messaggio.
- Prewalk: pianifica con il modello attivo e passa una sola volta a `@smol`; si arma dal composer senza riavviare la chat e si abilita anche sui singoli task.
- Titoli di poche parole generati dal modello leggero per le sessioni della chat (visibili anche nel `/resume` del terminale) e per i task in coda, che diventano il nome della corsia quando il task parte in una corsia nuova. Si disattivano in Impostazioni → Task.
- Stop a due tempi in chat e nel terminale: il primo clic interrompe; se l'agente non si ferma il pulsante diventa «Forza arresto» e il secondo clic chiude il processo con tutti i suoi figli. Vale anche per `Ctrl+C` e `Alt+C` nella chat.
- Le domande dell'agente sopravvivono a un ricaricamento della finestra e si possono rispondere indifferentemente dalla finestra principale o dalla Companion; vale la prima risposta. Le domande di un processo `omp` ormai chiuso non ricompaiono.
- Quando la chat resta senza risposta a un comando, Studio salva un rapporto diagnostico nella cartella dei log e ne indica il percorso nell'errore.
- Menu contestuale sui task in coda (tasto destro o `Shift+F10`): Avvia, Nuova corsia, Modifica, Copia prompt, Sposta su/giù ed Elimina.
- Nome, sigla, colore e preferenze delle schede progetto restano salvati e tornano alla riapertura; nel selettore dei progetti le cartelle si cercano anche per sigla o nome personalizzato.
- Badge `+X -Y` con le righe aggiunte e tolte rispetto a HEAD su schede progetto, pannello e task completati.
- Laboratorio prototipi (sperimentale, da attivare in Impostazioni → Generale): ogni prototipo React 19 + Tailwind v4 è una corsia del progetto con anteprima live, un Git interno che salva ogni richiesta come revisione recuperabile e un agente che legge il progetto originale ma scrive solo nel prototipo. I prototipi si riaprono dal popover del progetto e si eliminano definitivamente dal menu della scheda; `Ctrl+Alt+P` crea un prototipo libero, associabile in seguito a un progetto.
- Accesso ai provider OAuth dalle Impostazioni: «Accedi di nuovo», «Aggiungi account» e «Accedi con OAuth» aprono un terminale integrato con `omp login <provider>` e l'elenco degli account si aggiorna alla chiusura.
- La chat vuota mostra il banner di `omp` con la versione installata, animato alla prima apertura; lo stesso banner in fil di ferro sostituisce i riquadri grigi mentre `omp` si avvia o una sessione si carica.
- Dopo un aggiornamento di `omp` la chat vuota mostra sotto il banner quante novità sono arrivate, come fa il terminale: un clic sull'avviso o `/changelog` (`/changelog full` per l'elenco completo) le apre in una finestra. Una volta lette l'avviso sparisce anche dal terminale.

### Changed
- Nuovo logo: il pi greco squadrato di omp. Su Windows l'icona è il solo pi e la finestra passa alle gambe bianche quando la barra delle applicazioni è scura; su macOS e Linux il pi sta su un riquadro arrotondato scuro. Il logo della barra superiore e della Companion segue il tema.
- Il livello di thinking si sceglie sempre con uno slider che mostra solo i livelli accettati dal modello scelto, nel composer, nel Task Editor e nei Ruoli; anche il ciclo rapido salta i livelli non accettati.
- La finestra di contesto del composer mostra la stessa ripartizione di `/context` (prompt di sistema, strumenti, skill, messaggi, riserva di compattazione e spazio libero).
- Gli esiti dei comandi di Studio e gli avvisi di avvio (cambio di ruolo, modello o thinking, copia, fork, rinomina, errori di comandi e allegati, strumenti MCP non montati) compaiono in un'etichetta sopra il composer invece che nella chat, che resta sulla schermata di benvenuto. Le conferme spariscono dopo 4 secondi, gli avvisi dopo 8, gli errori quando li chiudi o invii un nuovo messaggio.
- Su macOS «Riavvia e Installa» sostituisce da solo l'app installata e la riapre, senza aprire il DMG; se non può farlo riapre il DMG come prima.
- Storico delle sessioni su due righe (titolo e ora, poi il primo messaggio) raggruppato per Oggi, Ieri, Ultimi 7 giorni, Ultimi 30 giorni e Più vecchie; l'elenco legge solo le cartelle del progetto e una sessione lunga si riapre senza animazione a cascata.
- Schede dei progetti più sobrie: la scheda attiva ha una tinta leggera del colore del progetto, il pallino respira mentre un progetto lavora in background, un anello ambrato fisso segnala il lavoro finito e uno che respira la risposta attesa; i prototipi del Laboratorio hanno un'icona propria.
- Il modello si sceglie con lo stesso selettore nel composer, nei task, nei ruoli e nel ciclo `Ctrl+P`, e la ricerca trova anche nomi scritti con spazi al posto dei trattini.
- Dialoghi, conferme, guida alle scorciatoie e impostazioni usano finestre e controlli condivisi, accessibili da tastiera e proporzionati al contenuto; nelle impostazioni `Ctrl+Invio` salva ed `Esc` annulla la modifica senza chiudere la finestra.
- La Companion parla come Studio: è opaca, il campo del task è il composer della chat con i badge di progetto, direttiva, ruolo e file, le domande usano le stesse opzioni della chat e la finestra si apre e si chiude con una breve dissolvenza. Il progetto di destinazione si indica con `#progetto`, mentre `@` resta per i file.
- Quote con un solo indicatore ad anello che segue il tema, in un popover non modale che mostra per primo il provider del modello in uso; il blocco per quota esaurita compare nel vassoio sopra il composer con «Passa a … e riprendi».
- La barra inferiore mostra solo le versioni di Studio e `omp` e lo stato dell'agente della corsia aperta.
- Colonna File e Git come in VS Code: icone colorate per linguaggio, nomi tinti dallo stato Git, file esclusi da `.gitignore` attenuati e guide di rientro; il menu dei branch è un popover e Pull, Push e Sincronizza sono in evidenza solo quando c'è qualcosa da fare.
- Pannello Agente con le schede Coda, Sessioni e Regole come selettore con i conteggi; il prompt dei task in coda è formattato, un clic sul testo lo apre o chiude e non avvia mai il task, e «Avvia», «Nuova corsia» e «Modifica» restano visibili anche in vista compatta.
- Il Task Editor scrive come la chat: stessi tag `@file` e `/comando`, screenshot in miniatura, «Salva» (`Ctrl+Invio`) come azione principale con «Avvia ora» e «Avvia in nuova corsia» accanto; ruolo, modello, thinking e contesto dell'editor sono visibili sotto il prompt e le direttive sono chip.
- Colonna centrale, Browser Studio e Laboratorio con una sola barra da 32 px, schede dell'editor con punto ambra per le modifiche non salvate, banner su superficie neutra e la whiteboard Mermaid che segue il tema.
- Il terminale si ferma dalla testata della colonna, con lo stesso pulsante della chat; il banner della quota sopra il terminale sparisce perché l'errore lo mostra già la TUI, e il terminale usa tutta l'altezza della colonna.
- Le schede delle colonne si leggono in frase: «File · Git · Agente» a sinistra, «Terminale · GUI» a destra.
- Chat più pulita: niente linea tra conversazione e composer, pulsante di invio tondo, titoli mai più piccoli del testo, l'elenco delle chiamate agli strumenti aperto di default e fermo sull'ultima chiamata, la palette di `@` e `/` sopra la riga del cursore.
- Todo, subagenti e job usano gli stessi segni di stato neutri del vassoio; il pannello di un subagente mostra il suo lavoro formattato e trattiene la tastiera finché è aperto.
- Ordine «Attività recente» della barra progetti stabile: un progetto passa in testa solo quando un agente si mette al lavoro, `Ctrl+Tab` scorre tutti i progetti senza rimbalzare tra i primi due e l'ordine resta dopo un riavvio.
- Il selettore dei progetti (`+`) mostra solo le cartelle non ancora aperte e i repository remoti disponibili.
- Avvio più rapido: parte subito solo l'agente del progetto attivo, gli altri uno alla volta in background (subito quelli con task in coda); i file si aprono senza aspettare git, quelli oltre 5 MB o binari mostrano un avviso, e con Studio minimizzato non partono controlli git in background.
- Studio registra i tempi di avvio, apertura file, caricamento sessioni e comandi git in `perf-trace.log`, nella cartella dei log, per capire dove si perde tempo.
- Su macOS le scorciatoie del composer (`Alt+R`, `Alt+N`, `Alt+1`…) si usano con `Ctrl+Opzione`, così Opzione torna a scrivere caratteri come € ç ñ; fuori dal composer `Ctrl+Opzione` resta per le scorciatoie globali.
- «Disconnetti» nella sezione GitHub scollega solo Studio; se l'accesso passa dalla GitHub CLI un dialogo chiede se uscire anche da `gh`. Il token salvato è leggibile solo dal proprietario (macOS e Linux).
- Su Linux la sezione GitHub rimanda a cli.github.com per installare la CLI.
- macOS è supportato su Apple Silicon (chip M).

### Removed
- Lo spinner sulle schede dei progetti al lavoro: lo stato lo indica già il pallino.
- Il pulsante «Laboratorio» della barra superiore: i prototipi si aprono per progetto dal popover o dalla riga delle corsie.
- Le funzioni del vecchio Laboratorio: confronto di 3-5 varianti, annotazioni sull'anteprima, renderer Chromium dedicato, esportazione come progetto Vite e pacchetti di consegna alla sessione principale. I prototipi creati con la 1.6.0 non vengono importati: restano su disco in `<progetto>/proto/<id>/` e le bozze (su Windows) in `%LOCALAPPDATA%\omp-studio\lab\drafts`.

### Fixed
- La chat non resta più indietro di minuti mentre l'agente scrive file lunghi e non compaiono più errori «Nessuna risposta … entro 60s» a sessione apparentemente ferma: Studio riceve da `omp` solo le parti nuove dei messaggi.
- Un errore nella gestione di un evento non blocca più tutti gli aggiornamenti successivi della chat lasciandola su «In esecuzione».
- La barra sotto il composer non resta più su «in avvio...» mentre l'agente lavora e il selettore mostra il modello in uso.
- Riprendendo una sessione, testo dell'assistente e chiamate agli strumenti tornano nel loro ordine reale.
- La chat riprende a seguire i nuovi contenuti quando torni in fondo dopo aver letto i messaggi precedenti.
- Nel composer il ruolo scelto resta quello mostrato anche quando più ruoli usano lo stesso modello, e `Ctrl+P` percorre davvero tutti i ruoli del ciclo.
- Nelle domande dell'agente, Invio sul pulsante «No» risponde «No» invece di «Sì», e un doppio Invio non invia la risposta due volte.
- Con i metodi di input IME (giapponese, cinese, tasti morti) Invio conferma il carattere senza inviare il messaggio.
- Incollare testo da Word, Excel o Outlook inserisce il testo invece di un'immagine allegata.
- Il tool dei task dell'agente non cancella più screenshot, titolo, modello e contesto dell'editor dei task in coda quando aggiunge o modifica un task.
- Il ruolo di un task non tronca più i modelli con i due punti nel nome (per esempio `ollama/qwen3:32b`).
- I tooltip si chiudono al clic su pill, badge e bottoni, compaiono dopo 300 ms e non ripetono le etichette dei pulsanti di chiusura.
- Il popover delle quote si apre anche con più account collegati allo stesso provider: ogni account ha la sua sezione.
- L'aggiornamento di `omp` dalla barra inferiore funziona anche su macOS con Studio aperto da Finder o Dock, e la versione mostrata si aggiorna quando `omp` viene sostituito.
- Le sessioni salvate in cartelle con nomi non riconosciuti non spariscono più dallo storico del progetto.
- L'anteprima dei prototipi creati dall'agente (`studio_preview`) non resta più nera: gira in una sandbox con regole di sicurezza proprie e librerie a versione fissa, e un errore mostra il messaggio reale. I prototipi con icone creati prima vanno rigenerati.
- All'avvio Studio non riapre più l'anteprima di un prototipo di una sessione precedente, e cambiare rapidamente anteprima non mostra più il file precedente.
- Chiudere un terminale mentre si avvia non lascia più un processo `omp` in background; su macOS e Linux chiudere una chat o uscire da Studio termina anche i processi avviati dall'agente, e i file di configurazione temporanei delle sessioni non restano nella cartella temporanea.
- Alla chiusura di Studio le ultime modifiche a progetti e corsie vengono salvate.
- La scorciatoia della Companion chiude la finestra anche se l'interfaccia non risponde; Escape chiude la palette dei suggerimenti senza chiudere la finestra e la puntina si vede sempre.
- Con il Laboratorio disattivato, `Ctrl+Alt+P` apre l'impostazione per attivarlo invece di non fare nulla.
- L'interfaccia in inglese non mostra più testi in italiano in impostazioni, chat, strumenti, blocchi di codice, browser integrato, pannello Git, albero dei file, editor, terminale, pulsante «Coda» della barra superiore, controlli del Doctor e direttive dei task.
- Con la colonna della chat stretta, per esempio accanto all'anteprima di un prototipo, il composer mantiene il margine laterale e ruolo, modello, thinking e prewalk scorrono in orizzontale invece di uscire dal bordo; il pulsante di invio resta sempre visibile.
- L'app per macOS scaricata dal DMG si apre invece di essere segnalata come «danneggiata»: il bundle è firmato per intero (firma ad-hoc). Finché non è notarizzata, al primo avvio serve Impostazioni di Sistema › Privacy e sicurezza › «Apri comunque».
- Su Linux l'aggiornamento sostituisce l'AppImage in uso e riavvia Studio; con il pacchetto `.deb` Studio resta aperto e spiega come completare l'installazione.
- L'aggiornamento di Studio indica l'impronta SHA-256 come verificata solo dopo il download.
- L'aggiornamento al canale Nightly non fallisce più con errore 404 subito dopo una pubblicazione e non ripiega sull'installer di una build precedente.
## [1.6.0] - 2026-09-21

### Added
- Cronometro live su ogni strumento in esecuzione: accanto al nome del tool il tempo trascorso scorre a decimi di secondo (`0.1s`, `12.8s`, e oltre il minuto `1m 14s`) e al termine si ferma sulla durata reale della chiamata, in tinta più attenuata. Durante un comando lungo — build, test, installazione di dipendenze — si vede a colpo d'occhio che il lavoro procede, anche con il gruppo di strumenti chiuso, dove il cronometro compare ora accanto al testo di stato. Le cifre sono a larghezza fissa e la colonna del tempo è riservata: nulla si sposta mentre i numeri cambiano. Un solo orologio serve tutte le chiamate della sessione e si spegne quando nessuno strumento è in esecuzione.
- Strumento di audit e ispezione qualitativa delle icone: nuovo script di verifica `npm run check:icons` (`scripts/check-icons.mjs`) per censire tutte le icone del registro `$lib/icons`, garantire la risoluzione corretta in Lucide, prevenire import diretti non autorizzati e rilevare SVG inline grezzi nei componenti; nuova modale interattiva di ispezione accessibile da «Impostazioni → Aspetto» con anteprima multi-scala (14px, 16px, 20px, 24px), verifica contrasto, copia rapida dell'import e tracciamento dello stato di migrazione.
- Avvio fluido dei task dalla coda: al click su Avvia la riga collassa immediatamente dalla lista della coda e il prompt compare subito come primo messaggio della chat con animazione fluida (sfocatura progressiva, dissolvenza ed espansione d'altezza via `chatReveal`), nascondendo i tempi tecnici di spawn del processo `omp`, handshake RPC e inizializzazione della sessione; se l'avvio richiede più di 400ms compare sotto la bolla l'indicatore discreto «Avvio della nuova sessione...» con effetto shimmer, e in caso di errore o chiusura anomala il prompt si ritira simmetricamente mentre il task rientra in cima alla coda con un lampo visivo.
- Scorciatoia da tastiera Ctrl+Tab (e Ctrl+Shift+Tab) per passare rapidamente al progetto aperto successivo o precedente, con navigazione ciclica coerente con l'ordine della barra progetti e supporto universale sia da chat che da terminale integrato.
- Visualizzazione unificata delle attività per fasi TODO e subagenti: l'avanzamento dei lavori e i processi in background sono presentati in righe compatte con indicatori di stato chiari e coerenti (completato in verde con spunta, errore in rosso con croce, bloccato in ambra con avviso, abbandonato o interrotto in grigio), anello di caricamento per le attività in corso e dettagli tecnici espandibili su richiesta con un click, senza aperture automatiche invadenti e nel pieno rispetto delle impostazioni di movimento ridotto.
- Quando nomini un testo dell'interfaccia — «label Dati dell'immobile da ridurre di dimensione», «riduci il testo Totale contributo», il badge citato fra virgolette o backtick — Studio cerca da solo quel testo nel progetto prima di inviare il messaggio e allega all'agente il file e la riga esatti, con due righe di contesto. L'agente parte già dal punto giusto: una lettura mirata, una modifica, una verifica, senza aprire file a caso. La ricerca è locale e a tempo (si ferma entro un quarto di secondo), usa `git grep` dove disponibile, salta cartelle come `bin`, `obj`, `node_modules` e `.git`, ignora i file binari e non esce mai dalla cartella del progetto; se non trova nulla o non riesce, il messaggio parte identico a prima. Insieme al testo viene allegato anche l'elenco compatto dei file modificati nel progetto (solo nomi e stato, nessun diff e nessun contenuto), assente quando non c'è nulla di modificato.
- Interfaccia bilingue italiano/inglese con selettore in «Impostazioni → Generale»: la lingua segue di default quella del sistema operativo e può essere fissata a mano su Italiano o Inglese. Il cambio è immediato e non ricarica la finestra, quindi sessioni dell'agente, terminali e anteprime live restano attivi mentre i testi si riscrivono. Date, orari, numeri e importi seguono la regione dell'utente, e la documentazione utente (README, scorciatoie, changelog) è disponibile nelle due lingue.
- Rilevamento automatico dell'attesa di input e risposte rapide post-turno via Companion e notifiche OS: estesa l'analisi del turno con modello leggero `smol` per riconoscere quando l'agente termina formulando domande, conferme di piani o richieste di decisione senza invocare formalmente il tool `ask`; il progetto passa immediatamente allo stato di attenzione «Chiede risposta», evidenziandosi nella barra progetti e facendo comparire in cima al Companion la card interattiva con la domanda estratta e le opzioni cliccabili, inoltrate direttamente come nuovo prompt alla chat; se l'app è in background, scatta immediatamente la notifica desktop OS con il testo della domanda per consentire all'utente di rispondere entro i 5 minuti preservando la cache hit di Anthropic.
- Modale di sicurezza alla chiusura di un progetto con protezione dei task in esecuzione e in coda: intercetta la chiusura del singolo progetto e avvisa se sono presenti task in coda o un'elaborazione attiva, lasciando scegliere se conservare o eliminare la coda; chiudendo con un task in avvio (dispatching) il task viene riportato in cima a .omp/tasks.json, intatto alla riapertura. La chiusura dell'applicazione invece non fa domande: le code restano nei rispettivi progetti, i task in dispatching tornano in cima alla propria coda e la finestra si chiude subito.
- Laboratorio prototipi frontend React 19 + Tailwind v4: nuovo spazio GUI dedicato nella colonna centrale di Studio per ideare, confrontare 3-5 varianti di componenti e iterare flussi multischermata con dati simulati in modo isolato e sicuro, operando in concorrenza simultanea con l'agente principale nello stesso progetto.
- Anteprima interattiva con selezione elementi e annotazioni legate alla revisione: toolbar responsive con preset Desktop (1280x800), Tablet (768x1024) e Mobile (375x667), zoom, ricarica e modalità di ispezione visuale a schermo con redazione automatica di password e token Bearer, e blocco preventivo di annotazioni inviate su revisioni non più attive.
- Compilazione ed esecuzione offline senza CDN esterna: compilatore locale `esbuild-wasm` con resolver a VFS chiuso, worker thread isolato e catalogo dipendenze fissate (React 19.2.8, Tailwind v4.3.3, Lucide, Radix Dialog, Recharts, Motion) con bundle fidati precompilati in locale per l'avvio immediato senza connessione internet.
- Renderer Chromium gestito con policy di rete attiva e watchdog crash-recovery: processo Chrome for Testing dedicato con profilo temporaneo privo di dati personali, origine virtuale `http://lab.virtual` senza bridge nativo Tauri, intercettazione CDP nel controller che blocca navigazioni `location.href` e richieste esterne non autorizzate con `BlockedByClient`, e watchdog con arresto istantaneo dei cicli infiniti in meno di 2 ms e riciclo del target.
- Broker di scrittura confinata su percorsi reali e allowlist tool con rifiuto per difetto (deny-by-default) in estensione autonoma per OMP: blocco di shell (`bash`), interpreti (`eval`), scritture generiche, browser host, debugger e MCP; validazione su percorsi canonici con blocco di traversal `..`, percorsi assoluti, confini fra prototipi e symlink/junction; preservazione della delega ai subagenti autori che ereditano i medesimi vincoli.
- Revisioni locali per richiesta di modifica con stato atomico dei file, esito e chiusura esplicita (`rendering-ready`, `verified`, `interrupted`): ripristino non distruttivo di una revisione precedente senza riscrittura della storia e duplicazione del prototipo con registrazione della provenienza (storia e contenuti rimangono fuori da Git nell'archivio locale di Studio).
- Acquisizione del contesto stabile dal progetto con selezione mirata: lettura del working tree effettivo comprese modifiche non committate dell'utente, impronte crittografiche SHA-256 e provenienza, esclusione rigorosa di credenziali e file di segreti, verifica della coerenza a più passaggi contro scritture concorrenti del principale, lettura congelata per i tool di contesto e rilevamento della deriva (drift) con aggiornamento solo su richiesta esplicita dell'utente senza rigenerare il prototipo.
- Export autonomo e handoff adattivo al principale: esportazione di qualsiasi revisione come progetto React indipendente standard con build Vite + Tailwind v4, e pacchetto di consegna strutturato per l'adattamento da parte dell'agente principale allo stack reale del progetto (anche Svelte 5) senza auto-merge forzato.
- Retrocompatibilità e migrazione reversibile di `.gitignore`: i vecchi prototipi HTML generati da `studio_preview` (`proto/*.html`) restano leggibili e apribili, mentre la regola automatica `.gitignore` viene aggiornata a `proto/*.html` per consentire il tracciamento in Git dei nuovi prototipi in `proto/<id>/` senza toccare le regole scritte dall'utente.
- Composer del Companion con suggerimenti `!` per tutti i ruoli configurati e per i modelli più usati tra i progetti, selezionabili da tastiera, e allegati immagine tramite selettore file, incolla o trascinamento con anteprima e rimozione prima del salvataggio.
- Rilevazione dell'arresto per quota esaurita e recupero assistito su GUI, TUI e Companion: rileva in tempo reale quando un agente si ferma per esaurimento quota, crediti o limiti di spesa del provider senza riserve configurate, impostando lo stato di attenzione persistente; propone con un click il cambio verso il prossimo ruolo sano e rilancia il turno fallito tramite `/retry` preservando il contesto ed evitando la riesecuzione non idempotente dei tool già applicati; esteso al Companion con card prioritaria e commutazione automatica da terminale a GUI in un solo click; introdotto avviso preventivo non bloccante «senza riserve» nel composer per modelli privi di catene di fallback.

### Changed
- Le card progetto nella Companion mostrano sempre tutti i progetti aperti, senza il pulsante «+N altri progetti» che li nascondeva. Il nome del progetto e' ora su una riga dedicata, sempre visibile: quota, stato e contatore coda stanno su una seconda riga sotto il nome, cosi' le informazioni non si sovrappongono e nessun chip puo' schiacciare il nome fino a nasconderlo.
- La finestra Companion ha una struttura nuova: il campo del nuovo task sta sempre in cima, sempre grande e prende sempre il fuoco, e sotto ogni progetto aperto ha la sua card. La card del progetto che ti fa una domanda si allarga a tutta la finestra e le altre scendono sotto; un progetto al lavoro mostra su una riga cosa sta facendo, uno fermo i prossimi task in coda (tre, poi il residuo), e uno che ha appena finito le prime righe di cio' che ha detto con quanto tempo e' passato. Il nome del progetto apre la finestra principale su quel progetto: «ha finito, fammi vedere cosa ha fatto» non passa piu' dalla coda dei task. Il `+` accanto allo stato precompila il campo con la menzione di quel progetto. In modalita' Spotlight la finestra adatta la propria altezza al contenuto, in modalita' Widget resta quella che hai scelto. Rimossi il riepilogo aggregato delle code e la paginazione delle richieste: ogni domanda ha adesso la sua card.
- Aggiornamento icona del thinking effort a standard Lucide: sostituito il vecchio SVG inline rudimentale nello slider del thinking effort (`ReasoningSlider.svelte`) con l'icona ufficiale vettoriale ad alta definizione `IconBrain` (da `@lucide/svelte/icons/brain`), dimensionata e stilizzata tramite il token globale `--icon-size` con stroke uniforme e contrasto ottimale.
- «Ha finito» e «fermo, dammi un compito» non sono piu' lo stesso stato: un lavoro concluso resta segnalato come completato finche' non riporti il fuoco su quel progetto, anche quando era il progetto aperto nella finestra principale.
- Laboratorio prototipi frontend isolato e parcheggiato dietro flag alpha (disattivato per difetto): l'accesso alla superficie del Laboratorio è ora regolato dall'impostazione «Laboratorio prototipi (alpha)» in Impostazioni → Generale; con il flag spento i comandi e la scorciatoia Ctrl+Alt+P rimandano alla configurazione, e il codice del Laboratorio viene caricato tramite import dinamico solo all'apertura effettiva, eliminando l'impatto sul tempo di avvio e sul bundle iniziale.
- La cronologia della chat comprime soltanto i tool operativi: commenti e spiegazioni dell'agente restano leggibili nel flusso, mentre le domande `ask` con le relative risposte rimangono come elementi autonomi e separano i gruppi di lavoro.
- L'attesa dell'agente ha un indicatore nuovo: una griglia di nove punti in cui l'accensione scorre da sinistra a destra, la scritta «Sta pensando» attraversata da un riflesso luminoso e, dopo il primo secondo e mezzo, il tempo trascorso in cifre a larghezza fissa (`0.3s`, `12.4s`, `2m 5s`). Il cronometro misura l'attesa dell'intero turno, quindi non riparte da zero quando l'agente alterna pensiero, testo e strumenti. La stessa griglia sostituisce il pallino di stato nell'intestazione dei gruppi di strumenti, dove resta sempre visibile e cambia colore invece di comparire e sparire: grigia a lavoro finito, rossa in caso di errore. Quando uno strumento è in esecuzione e il modello non ha dichiarato un intento, l'intestazione ora dice quale strumento sta usando invece di mostrare solo un numero. Con le animazioni disattivate o con la riduzione del movimento di sistema la griglia resta ferma e leggibile e il cronometro continua a scorrere.
- Le sessioni dell'agente avviate da Studio leggono i file in porzioni più ampie (1200 righe invece del valore predefinito) e ricevono una direttiva permanente di economia: raggruppare in una sola risposta le ricerche indipendenti già individuate, cercare il testo letterale prima di aprire i file, leggere solo i file e gli intervalli utili, gestire da sé un lavoro su un singolo file, delegare soltanto quando ci sono almeno due filoni davvero indipendenti (inviati insieme, senza attese a vuoto) e fare una sola verifica mirata alla fine. Il risultato sono meno giri a vuoto prima della prima modifica. Vale solo per i processi avviati da Studio: la configurazione personale in `~/.omp` non viene toccata, e le sessioni già aperte adottano i nuovi valori alla riapertura.
- Avvio di Studio e delle schede terminale più rapido e stabile: eliminato un processo PowerShell bloccante dalla preparazione delle notifiche Windows, sostituito il wrapper PowerShell del terminale con `cmd.exe`, parallelizzata la lettura iniziale dei progetti e riutilizzati tema e preferenze già risolti prima del primo fotogramma, evitando la schermata «nessun progetto» e il passaggio visibile della quota dal vecchio anello alla barra configurata.
- Companion ridisegnata con componenti dedicati: domande dell'agente più leggibili, token del composer allineati al design system neutro; in Spotlight la chiusura al blur è disattivata di default (solo Esc, configurabile).
- Animazione fluida per l'apertura e chiusura della barra laterale: la comparsa e scomparsa della sidebar azionata dall'icona di Pi in alto a sinistra (e dalla scorciatoia Ctrl+Alt+B) è ora animata con transizione fluida del layout a griglia, dissolvenza e scorrimento del contenuto senza scatti o ricalcoli di reflow, con feedback tattile alla pressione dell'icona e rispetto automatico delle preferenze di movimento ridotto.
- Rendering inline dei token e rimozione del testo duplicato nel Companion: i token riconosciuti (`@progetto`, `/direttiva`, `!ruolo` o `!modello`) vengono renderizzati direttamente come pillole semantiche colorate (blu per i progetti, verde per le direttive, viola per ruoli e modelli) dentro l'area di scrittura preservando l'allineamento perfetto del cursore e la modifica fluida del testo; eliminata la duplicazione del prompt e dei tag sotto il campo, lasciando l'area sottostante solo per eventuali avvisi reali o ambiguità.
- Opzioni di configurazione del task sempre visibili e integrate nel layout: rimosso l'accordion comprimibile e il contenitore a scheda del TaskEditor in favore di un flusso naturale direttamente sotto l'area di testo del prompt, con sezioni dedicate per profilo/ruolo, modello specifico, livello di thinking effort e griglia delle direttive con conteggio attivo.
- Il campo per i task del Companion ha ora la forma di un composer da chat: una sola superficie arrotondata che cresce con il testo (una riga a vuoto, fino a otto), Invio per salvare e Maiusc+Invio per andare a capo, pastiglie cliccabili `@progetto`, `/direttiva` e `!ruolo` al posto del testo di aiuto, e pulsante di invio tondo che gira mentre salva. L'anteprima dell'interpretazione è diventata una striscia sotto il campo invece di una scheda con una scatola dentro, e un progetto non ancora riconosciuto è segnalato come avviso e non come errore.
- La ricerca dei modelli è più tollerante: trattini, punti, barre e spazi non contano più e i termini possono essere scritti in qualsiasi ordine, così «gpt 5.6», «gpt 56» o «gpt sol» trovano tutti `codex-openai/gpt-5.6-sol`. Vale nel menu modello del composer, nel selettore modello, nella scheda Catalogo delle impostazioni e nei suggerimenti `!` del Companion.
- I messaggi di sistema dell'agente non sono più muri di testo con XML in chiaro. Il risultato di un subagente in background diventa una riga compatta con stato, ruolo, durata, peso della risposta e la sua sintesi, e un click apre il transcript completo nel cassetto; i messaggi scambiati tra agenti mostrano mittente, corpo formattato e a cosa rispondono, senza il testo di servizio destinato al modello; i promemoria e le istruzioni interne che `omp` scrive per l'agente e non per te restano nascosti, e il nuovo interruttore «Mostra i messaggi interni dell'agente» in Impostazioni → Generale li riporta a schermo come righe compatte quando serve capire cosa sta guidando l'agente. Tre o più avvisi di sistema di fila si raccolgono in una sola riga espandibile. Il promemoria dei todo rimasti aperti non viene più stampato in chat: la striscia dei todo mostra invece un contatore dei solleciti (`1/3`), che diventa ambra all'ultimo tentativo quando l'agente è in stallo. Lo stesso trattamento vale dentro il cassetto del transcript di un subagente.

### Fixed
- La risposta rapida con testo precompilato (prefill) nella finestra Companion inoltra correttamente la risposta anche senza modifiche manuali, evitando lo stallo dell'agente in attesa di input.
- Il contesto della conversazione nelle domande della Companion non e' piu' testo grezzo: grassetto, elenchi, titoli, citazioni e blocchi di codice sono resi come nella chat, e il riquadro nasce sulla **fine** del messaggio invece che sul suo inizio. La parte che serve a rispondere e' la conclusione, non il preambolo; risalire il messaggio resta possibile scorrendo.
- Raggruppamento dei tool e de-duplicazione dei footer modello nella timeline: le chiamate a tool operativi consecutivi (con i relativi passaggi di thinking/ragionamento interno privi di testo o immagini per l'utente) vengono ora correttamente accorpate in un unico gruppo compatto anziché generare card isolate con footer modello ripetuti a ogni turno; i commenti narrativi e le spiegazioni dell'agente restano leggibili nella timeline principale e il footer con modello e costo ricompare unicamente alla risposta finale.
- I task eliminati esternamente non risorgono più alla rilettura del progetto: la sincronizzazione da file su disco (watcher, finestra Companion o comando /tasks) sostituisce ora la lista in memoria preservando esclusivamente i task in spedizione non ancora consegnati ad omp, evitando che task cancellati ricompaiano al salvataggio successivo.
- Gli errori ordinari dell'agente non bloccano più la coda con falsi allarmi di quota: la condizione di blocco quota viene attivata unicamente a fronte di reali esaurimenti di crediti o limiti di spesa comunicati dal provider, e viene azzerata automaticamente all'invio di un nuovo prompt o all'avvio di un turno di lavoro.
- La modalità di notifica sintetica non mostra più il testo della domanda dell'agente nel centro notifiche o nella schermata di blocco, preservando la riservatezza impostata dall'utente.
- La scorciatoia Ctrl+Tab per scorrere tra i progetti aperti rispetta i campi di testo, l'editor Monaco e i dialoghi modali, evitando cambi accidentali di progetto durante la digitazione o la conferma.
- I menu, le descrizioni delle scorciatoie e i popover di stato rispondono immediatamente al cambio lingua nelle Impostazioni senza richiedere il riavvio dell'applicazione.
- Tutte le azioni e le etichette di stato della finestra Companion sono state localizzate in italiano e in inglese.
- I processi omp avviati tramite RPC vengono terminati in modo pulito alla chiusura di Studio, prevenendo processi orfani in background.
- Il fallimento nel caricamento iniziale dei progetti espone ora un avviso visibile a schermo e attiva la modalità di sola lettura protetta, anziché mostrare una finestra vuota ingannevole.
- La Companion non mostra più in coda un lavoro già svolto. Il task che lasciava la coda per partire veniva ricordato per sempre come «attivo», e la prima interruzione successiva — chiusura del progetto mentre l'agente lavorava, uscita da Studio — lo rimetteva in cima alla coda insieme all'ultimo task lanciato, anche se quel lavoro era finito da ore. Ora il ricordo dura solo la finestra in cui il prompt può davvero perdersi, cioè fino al primo segno di vita del processo omp: se il processo muore prima di riceverlo il task torna in coda come prima, se invece è arrivato in sessione resta nella sua sessione, riprendibile dallo storico, e non riappare fra le cose da fare.
- Studio non riempie più la cartella `~/.omp/logs` di file di log. Ogni interrogazione a `omp` (quote, catalogo modelli, versione, controllo aggiornamenti) fa nascere un processo, e `omp` apre un file di log per processo che poi non riesce più a togliere quando il PID viene riciclato dal sistema: sul profilo di prova erano 9.684 file per 32 MB, quasi 3.000 al giorno, di cui 1.762 solo per il pannello delle quote. Ora il log del processo appena consultato viene cancellato subito dopo la lettura, e all'avvio Studio ripassa i file che `omp` considera scaduti da oltre cinque giorni. I log delle sessioni vere dell'agente non vengono toccati.
- Il pannello delle quote interroga `omp` una volta per tutte le finestre e non lo fa più a finestra minimizzata. Prima ogni finestra aperta partiva col proprio timer da 90 secondi, anche di notte: sei finestre significavano sei processi e sei chiamate alle API dei provider ogni volta, con letture quasi simultanee (sul profilo di prova 716 intervalli sotto i 5 secondi in un giorno). Adesso il dato vive un minuto in una cache condivisa, letto una volta sola anche se sei finestre lo chiedono insieme; il pulsante «Aggiorna» resta immediato, con un pavimento di dieci secondi, e al ritorno in primo piano la quota viene riletta subito se è scaduta.
- Un task che non parte non viene più perso. L'avvio dalla coda considerava consegnato il prompt appena la chiamata di invio ritornava: se omp lo rifiutava, o se la sessione non era ancora stata pubblicata, il task usciva comunque dalla coda e restava soltanto una sessione vuota, senza il testo scritto. Ora il task lascia la coda solo a consegna confermata, altrimenti torna in attesa con il motivo a schermo. Se invece il prompt è in attesa della fine dell'insediamento e il processo omp muore prima di riceverlo, il task torna in cima alla coda con prompt, allegati e configurazione, invece di lasciare solo un avviso in chat. Un task in spedizione conta inoltre come lavoro in coda per la chiusura del progetto, che prima lo portava via senza chiedere nulla perché guardava solo i task ancora fermi.
- Lo storico dei lanci non viene più cancellato dall'altra finestra e non cresce senza limiti. L'elenco che arriva dalla Companion viene fuso con quello locale invece di sostituirlo: una copia più vecchia cancellava il lancio appena registrato, cioè l'unica copia del prompt di un task che ha lasciato la coda. Si conservano i cinquanta lanci più recenti per progetto, con prompt e immagini solo per gli ultimi tre, perché lo store globale dei task viene riscritto per intero a ogni modifica di coda: sul profilo di prova è passato da 3,5 MB a 171 KB.
- Rileggendo la coda di un progetto dopo una modifica esterna (terminale, comando `/tasks`, altra finestra di Studio) i task creati nel frattempo non vengono più scartati: il file resta la fonte, ma un task non ancora salvato rimane in coda invece di sparire.
- Nella scheda Coda del pannello Agente il pulsante «Nuovo task» occupa tutta la larghezza con testo centrato e il badge di stato («OMP sta lavorando», «Sessione OMP non aperta») sta sulla riga sotto, a piena larghezza: prima i due elementi si dividevano una colonna strettissima e l'etichetta del pulsante si spezzava su due righe. Le etichette di stato troppo lunghe vengono ora troncate con i puntini invece di sfondare il chip.
- La coda della Companion si comanda riga per riga: ogni task in attesa ha il suo pulsante per farlo partire subito e il suo cestino per toglierlo, le code lunghe mostrano i primi tre task e il residuo conteggiato senza scorrimento per non occultare i progetti che stanno lavorando.
- Il motivo per cui un lavoro non può partire si legge a schermo, in ambra sotto la coda, invece di stare in un suggerimento su un pulsante disabilitato che né il mouse né la tastiera riescono a interrogare. E il pulsante non è più attivo quando lo stato dell'agente è ancora sconosciuto: prima in quel caso il click non produceva nulla, in silenzio.
- La Companion parla una lingua sola: stato dei progetti, conferma di salvataggio, etichette dei pulsanti finestra e degli allegati passano dalla traduzione come il resto dell'applicazione. Prima, con l'interfaccia in inglese, nello stesso elenco convivevano «Awaiting response» e «Al lavoro».
- Corretti gli angoli del campo di scrittura nel layout Launcher, che risultavano vivi mentre tutto il resto della finestra è raccordato, e ripristinato il riquadro della scheda di recupero quota, che era senza sfondo né bordo: tre valori di stile riferivano nomi inesistenti e si azzeravano in silenzio.
- Testi colorati più leggibili nella Companion: stato «al lavoro», badge «Consigliata», conferma di salvataggio, prefissi dei token e intestazioni della cronologia usano ora la tinta pensata per il testo, superando la soglia di contrasto AA che prima mancavano (da 3,45:1 a oltre 5:1).
- Bersagli di click più grandi dove erano troppo piccoli per essere presi con sicurezza: pulsanti finestra, pastiglie `@ / !`, avvio di un task, «+N altri progetti» e rimozione di un'immagine allegata raggiungono i 24px richiesti, senza ingrossare la grafica.
- La coda task spiega perché un lavoro non può partire — mostrando anche la domanda reale che blocca la chat — invece di ignorare il clic; le domande facoltative poste a lavoro concluso non fermano più la coda e le card mantengono titolo, anteprima e indicatori dentro i propri bordi anche con testi lunghi.
- Il menu dei comandi `/` non copre più il testo del task: nell'editor dei task il pannello dei comandi si apriva sopra il campo di scrittura, nascondendolo per intero, e non si riusciva a rileggere quello che si stava scrivendo. Ora il pannello vive nel livello superiore della finestra, si apre sotto il campo, si ribalta sopra quando sotto non c'è spazio e si accorcia da solo nelle finestre basse, scorrendo al proprio interno invece di sbordare. Vale anche per la palette della chat, che non viene più tagliata dai riquadri circostanti.
- Meno furti di fuoco mentre l'agente lavora: il viewport del browser live non si riprende più il fuoco quando Studio è in secondo piano, i modali che compaiono da soli (avviso di aggiornamento, controllo modelli) non spostano più il fuoco su di sé se stai lavorando in un'altra applicazione, e il salto a una riga nell'editor non porta più il cursore in Monaco a finestra non attiva. Aggiunta inoltre una traccia diagnostica che registra ogni cambio di fuoco con l'attività dell'agente in corso, per individuare i casi residui.
- Digitando nell'editor con un agente attivo, i tasti non vengono più dirottati nel composer della chat: la funzione «type-to-focus» rispetta ora Monaco, il terminale e le altre superfici di scrittura.
- L'avvio di una seconda istanza dell'applicazione (per esempio da test, build o comandi lanciati da un agente) non ruba più il focus alla finestra in uso dell'utente: invece di forzare Studio in primo piano sopra le altre applicazioni aperte, l'evento viene segnalato in modo discreto con un avviso informativo sulla barra delle applicazioni.
- La Companion mostra subito i task in coda dei progetti già aperti, anche dopo un avvio o una riapertura: la sincronizzazione viene ripetuta quando compare la finestra, le code già lette non vengono più cancellate da una lettura globale tardiva e le modifiche effettuate dalla finestra principale raggiungono l'altra webview.
- Il layout della Companion cambia subito: scegliendo un preset in «Impostazioni → Companion» la finestra si ridisegna all'istante, senza chiudere e riaprire Studio. Vale per tutte le impostazioni e per il tema: quello che cambi nella finestra principale arriva alla Companion mentre è aperta.
- In tutti i cinque layout si può premere su un progetto per aprire e richiudere la sua coda task, con il pulsante «Avvia prossimo»: prima rispondeva solo il layout Cruscotto e negli altri il clic non faceva nulla. Le righe progetto sono ora raggiungibili anche da tastiera (Tab, Invio o Barra spaziatrice) e i layout Inbox e Cruscotto mostrano anch'essi l'elenco dei progetti.
- Con la finestra fissata l'elenco progetti è completo: l'invito «+N altri progetti — fissa la finestra» non compare più a finestra già fissata, e da finestra effimera quel pulsante ora la fissa davvero invece di sfissarla. Lo stato «fissata» è condiviso fra le due finestre, quindi la pastiglia della barra superiore e l'header della Companion non si contraddicono più.
- Il layout Cruscotto mostra le richieste di intervento dell'agente: prima erano invisibili proprio nel preset pensato per il monitoraggio, e le domande non si potevano rispondere dalla Companion.
- Nel layout Launcher la pastiglia «N richieste di attenzione» si richiude con un secondo clic; nel layout Inbox il composer compresso si apre con un clic (o da tastiera) mentre ci sono richieste da smaltire.
- In modalità Spotlight la maniglia di trascinamento non intercetta più i clic sul primo elemento della finestra (composer del Launcher, prima riga progetto del Compatto).
- Rinominare un progetto o cambiargli colore si riflette subito nella Companion, che prima restava sul vecchio nome fino al riavvio.
- Le code dei task non spariscono più chiudendo e riaprendo Studio. All'avvio Studio non leggeva `.omp/tasks.json` dei progetti aperti (la lista progetti arriva dal disco un istante dopo, e nessuno rileggeva le code), quindi alla chiusura salvava una coda vuota sopra il file di ogni progetto, cancellandone il contenuto. Ora la coda di un progetto viene letta prima di poter essere scritta: se la lettura non riesce, il salvataggio viene annullato invece di azzerare il file, un task aggiunto mentre il file è ancora in lettura non viene più perso, e svuotare una coda non la fa più riapparire. Anche l'aggiunta di un task dalla Companion e il comando `/tasks` del terminale ora si fermano con un errore invece di sovrascrivere una coda che non sono riusciti a leggere.
- Rimossa l'interruzione accidentale dell'agente con il tasto Esc: premere Esc all'interno di un progetto chiude solo modali, menu o palette e non interrompe più l'elaborazione in corso, che può essere fermata unicamente tramite il pulsante di stop dedicato.
- Risposta personalizzata e opzione «Altro» nel Companion: premendo l'opzione «Altro (scrivi la tua risposta)» o «Other (type your own)» nella card di risposta rapida del Companion si apre immediatamente il campo per digitare la risposta personalizzata con scorciatoia Invio, senza più inviare la stringa letterale al processo e senza scatenare il dump terminale CLI non formattato (con caratteri `▮` e prompt duplicati) come testo di dettaglio della domanda; ripuliti gli artefatti CLI dai messaggi di dettaglio e aggiunta l'etichetta «Consigliata» alle opzioni raccomandate.
- Gli agenti in background che falliscono per esaurimento quota o errore del provider non vengono più mascherati come «Completato»: lo stato del progetto preserva correttamente la condizione di attenzione evitando che l'icona verde di successo tragga in inganno l'utente.
- La chiusura di progetti e scratchpad dal relativo popover funziona di nuovo: il comando viene inoltrato prima che il pannello venga smontato, preservando anche la conferma per i progetti con task in coda o in esecuzione.
- Grafica del popover di progetto e sigla: sostituito il vecchio riquadro quadrato a dimensione fissa con un chip geometrico proporzionato identico a quello del cassetto della coda; le sigle personalizzate (come «OMP-S») non vanno più a capo né debordano, e l'intestazione si allinea con spaziatura e altezze coerenti su nome e percorso.
- Grafica del popover della coda e sigla progetto: sostituito il vecchio pallino rotondo a dimensione fissa con un chip geometrico proporzionato che ospita nitidamente qualsiasi sigla o abbreviazione di progetto (anche personalizzata come "OMP-S") senza andare a capo né sbordare; riorganizzato l'header di ciascun gruppo con allineamento naturale a colonna tra nome del progetto e stato di elaborazione, eliminando l'indentazione fissa disallineata.
- Raggruppamento delle chiamate tool e de-duplicazione del footer modello nella chat GUI: i commenti narrativi o di spiegazione emessi prima e tra le chiamate agli strumenti (tipici di modelli come Muse Spark o modelli contributor che non usano un canale di thinking dedicato) vengono ora inclusi nell'esecuzione del `ToolGroup` compatto anziché spezzare i tool in card singole isolate; all'interno del gruppo espanso i passaggi testuali vengono visualizzati con formattazione pulita e il badge del modello con relativo costo viene de-duplicato, comparendo solo in fondo alla risposta finale dell'assistente.
- Il Companion mostra di nuovo la domanda dell'agente e permette di risponderla: prima un progetto che chiedeva una risposta compariva con il solo stato «Chiede risposta» e nessuna domanda, perché la richiesta veniva scartata quando l'agente non allegava un messaggio di dettaglio (cioè quasi sempre). Ora la card riporta la domanda, la sua posizione nella sequenza (`1/2`), la descrizione di ogni opzione, gli ultimi messaggi della chat con il tasto per vederne di più, e un campo di testo per le richieste a risposta libera. Anche le notifiche di sistema e il popover del progetto mostrano il testo della domanda invece di restare muti.
- L'inserimento rapido dei task nel Companion interpreta localmente progetto, direttive e ruolo mentre si scrive e avvia il modello `smol` solo al salvataggio quando serve, evitando processi continui e l'errore Windows 206 causato da argomenti troppo lunghi.
- Il monitor del Companion mostra ora lo stato effettivo di ogni progetto e, solo per gli agenti al lavoro o in attesa di risposta, la quota del modello e dell'account realmente in uso.
- I delta delle chiamate agli strumenti (toolcall) durante lo streaming non vengono più scambiati per blocchi di pensiero, eliminando la comparsa di falsi riquadri «Ragionamento · 1 riga» intervallati tra risposte e tool.
- Colori del Companion ripristinati: pastiglie, avvisi, conferme e bordi accentati usavano nomi di colore inesistenti nel tema e venivano scartati dal browser, lasciando testo del colore ereditato su fondi trasparenti (il progetto mancante appariva come testo rosso nudo e l'avviso in blu senza riquadro).
- Il suggeritore `@progetto` e `/direttiva` del Companion non viene più tagliato: si apre sotto il campo nel livello superiore della finestra, mentre prima si apriva verso l'alto e finiva fuori dallo schermo o dentro l'area a scorrimento.
- Il punto colorato dei progetti nel Companion ha ora la stessa tinta della barra dei progetti nella finestra principale: la tinta del tema veniva interpretata come gradi HSL e ogni progetto usciva di un altro colore.
- Il focus non viene più strappato mentre si scrive un prompt: le domande dell'agente arrivate da progetti in background non rubano più il fuoco al composer o al TaskEditor, il type-to-focus globale non dirotta più la digitazione dai controlli di altre superfici, il viewport del browser live riprende il fuoco solo se è andato perso nel vuoto dopo un rimontaggio, e i tasti Esc/Ctrl+Invio premuti fuori dal TaskEditor non lo chiudono più.
- Le richieste di risposta dell'agente non riportano più Studio in primo piano mentre stai scrivendo in un'altra applicazione o nella Companion: la card riceve il focus solo se la finestra principale è già attiva.
- Risolto il falso stato di modifica all'apertura dei documenti nell'editor: Monaco ora preserva il BOM UTF-8 (`\uFEFF`) e allinea la baseline iniziale al caricamento, evitando la comparsa ingiustificata del pallino di non salvato e del pulsante «Salva» su file appena aperti dal filetree o dai link della GUI.
- La finestra Companion ricorda la dimensione che le hai dato: prima tornava più larga a ogni riapertura. La misura veniva salvata solo nell'istante in cui la fissavi (e comprendeva i bordi invisibili di ridimensionamento, che si sommavano a ogni giro), mentre fissarla dal pulsante nella barra superiore della finestra principale cancellava del tutto la dimensione memorizzata riportandola a 560x520. Ora posizione e dimensione si salvano quando chiudi la finestra e quando esci dall'applicazione, e restano quelle alla riapertura in entrambe le modalità (Spotlight e fissata).
- La Companion non lampeggia più mentre rispondi a una sequenza di domande nella finestra principale. Lo stato delle attenzioni viaggia con `emit`, che consegna anche a chi lo manda: la finestra principale si riapplicava il proprio annuncio e, poiché il passaggio da JSON toglie i campi vuoti che le domande `ask` portano con sé, lo giudicava diverso da quello appena pubblicato. Ne seguiva un rimbalzo continuo fra le due finestre: la card veniva ridisegnata decine di volte al secondo, il contenuto saltava su e giù e tornava sempre alla prima domanda. Ora ogni finestra scarta i propri annunci e il confronto considera identici un campo assente e un campo vuoto.
- Salvare un task dalla Companion è immediato anche la prima volta. Il salvataggio aspettava il caricamento completo dei modelli, che avvia `omp models --json` (circa due secondi) per un elenco che al task non serve: ora legge solo i ruoli configurati e il catalogo locale, mentre l'elenco completo dei modelli disponibili si carica in sottofondo all'apertura della finestra, dove serve alle menzioni `!ruolo` e `!modello`.
## [1.5.0] - 2026-09-08

### Added
- Layout personalizzabile con supporto a monitor verticali (portrait) e collasso della barra laterale: commutazione automatica o manuale tra vista orizzontale a 3 colonne e vista verticale con editor in alto e terminale/chat in basso divisi da splitter orizzontale, scorciatoia `Ctrl+Alt+L` e chip di stato nella barra superiore per ciclare la modalità, e possibilità di nascondere o mostrare la barra laterale (File/Git/Agente) con `Ctrl+Alt+B` o cliccando sul logo &pi; in alto a sinistra per dedicare tutta la larghezza all'editor e alla conversazione.
- Due stili per il popover delle quote, selezionabili in «Impostazioni → Aspetto» accanto a quello della chip: «Telemetria», con barra sottile, zona già consumata rigata e lettura di stato `OK / WARN / CRIT` per ogni finestra, e «Anello», con un indicatore circolare per finestra che si scarica e mostra una pastiglia di stato quando la quota scende. Le due card mostrano un'anteprima reale che cambia con la scelta, e lo stile vale sia nella finestra principale sia nel Companion.
- Colori semaforo attivabili separatamente per il popover delle quote: ora chip e popover hanno interruttori indipendenti, così si può tenere la barra superiore sui colori del tema e leggere invece verde/ambra/rosso nel dettaglio dei limiti (o viceversa).
- Il controllo dei modelli in «Impostazioni → Modelli» verifica ora anche le riserve di ogni ruolo e non solo i modelli primari, e non si limita più a cercare versioni più recenti: segnala i modelli che non è più possibile usare — ritirati dal catalogo del provider, non più offerti dalle credenziali attive, appartenenti a un provider disabilitato o senza credenziali — così una quota esaurita non porta più a un blocco inspiegabile su una riserva che nel frattempo è scomparsa. Il referto propone la sostituzione con il modello equivalente disponibile o la rimozione della riserva morta, e non modifica mai la configurazione senza conferma.
- Controllo dei modelli in background: parte all'avvio di Studio e si ripete ogni 12 ore, aggiornando il catalogo dai provider solo se ha più di un giorno. L'avviso non interrompe il lavoro: la chip «Impostazioni» mostra un punto esclamativo arancione quando un modello configurato non è più utilizzabile e un pallino blu quando sono disponibili solo aggiornamenti di versione; il clic porta direttamente alla sezione Modelli, dove ogni ruolo e ogni riserva con problemi è evidenziato con il motivo.
- Finestra Companion con doppia modalità Spotlight e Widget persistente (`Alt+Spazio`), Risposta Rapida (Quick Reply) con contesto chat per le richieste dell'agente e inserimento rapido dei task in linguaggio naturale: permette di rispondere alle domande di un agente in background e di catturare task per qualsiasi progetto senza interrompere la lettura o la navigazione su altre applicazioni; include interpretazione AI del testo (estrazione automatica di progetto, ruolo, modello e direttive), verifica preventiva dell'esaurimento quota con avvisi espliciti, memoria multi-monitor di posizione e dimensioni della finestra pinnata, pulsante Companion dedicato nella barra superiore di Studio e popover interattivo rapido sulle tessere di progetto in attenzione senza mai dover cambiare workspace o vista attiva.
- Hardening completo, ripristino automatico e accessibilità per Browser Studio: riconnessione automatica dello stream live con backoff limitato e pulsante di riprova immediata in caso di interruzioni, chiusura pulita e deterministica di tutti i canali del browser alla terminazione o errore della chat per evitare processi o file orfani, isolamento della tastiera alla superficie attiva con supporto alla navigazione (indietro, avanti, ricarica con scorciatoie standard), focus trap completo con gestione del tasto Escape sui dialoghi della pagina e sul selettore di schede Chrome Relay, e limiti rigorosi di memoria e messaggi in coda per garantire fluidità e stabilità in lunghe sessioni multi-progetto.
- Collegamento esplicito di una singola scheda del Chrome personale a Browser Studio tramite il Relay OMP esistente: il selettore mostra solo titolo, origine e stato necessari alla scelta; un grant monouso lega progetto, chat e target; screencast, input e inspector riusano la stessa `BrowserViewer`, i control epochs e il takeover privato; la revoca interrompe subito frame e controlli senza chiudere Chrome o perdere login e sessioni SSO; le capability Relay mancanti producono una diagnostica limitata alla scheda concessa.
- Gestione esplicita di dialoghi, popup, file, permessi e registrazione video per Browser Studio: gli alert, confirm, prompt e prima dell'uscita (beforeunload) generati dalle pagine sono visualizzati con modale dedicato in `BrowserViewer` senza bloccare il supervisor del runtime (interruzione immediata e sicura delle azioni dell'agente in assenza di policy automatica e risposta tracciata); le nuove finestre e popup aperti dalla pagina vengono adottati automaticamente come schede appartenenti alla stessa chat; i download da origini remote vengono trattenuti in quarantena sicura di progetto e trasformati in artifact di conversazione solo su consenso esplicito dell'utente; il caricamento file (`<input type="file">`) è vincolato all'apertura del selettore nativo del sistema operativo escludendo accessi generici o non supervisionati al filesystem da parte dell'agente (`UPLOAD_NOT_AUTHORIZED`); quattro capability distinte a livello di origine (lettura/scrittura appunti, geolocalizzazione, notifiche) configurabili direttamente dalla toolbar; registrazione video locale della scheda in container standard MJPEG/AVI tramite un generatore deterministico puro senza requisiti di `ffmpeg` esterno, con percorsi di salvataggio e cancellazione coordinati.
- Inspector mirato per Browser Studio: integrato direttamente nella superficie `BrowserViewer` senza incorporare Chrome DevTools completo; include Element Picker con highlight overlay non invasivo e tooltip semantico su coordinate CSS del viewport nativo per estrarre tag, ruolo ARIA, nome accessibile, testo, selettore CSS univoco, bounding box, stili computati rilevanti, componente React/Svelte e ritaglio PNG dello screenshot; pannelli Console (500 item con deduplicazione dei messaggi consecutivi e stack trace), Rete (200 item con aggiornamento in-place, filtri avanzati e download del corpo risposta on-demand) e timeline Actions (100 item) gestiti con ring buffer a memoria limitata e redazione automatica di credenziali URL, header sensibili e token Bearer; dock retrattile inferiore con navigazione da tastiera protetta dall'inoltro indebito di input al browser e pulsanti per l'invio selettivo del contesto strutturato e dello screenshot ritagliato direttamente nel prompt del Composer.
- Policy delle origini top-level, consenso persistente per progetto e redazione di sicurezza per Browser Studio: navigazione automatica per origini locali e loopback (localhost, 127.0.0.1, [::1]), consenso esplicito preventivo per nuove origini remote con banner e badge di stato in BrowserViewer, memorizzazione persistente per progetto con possibilità di revoca immediata dalle impostazioni o dalla toolbar, sospensione automatica delle azioni dell'agente in caso di redirect top-level verso origini non autorizzate, separazione netta tra navigazioni documentali e caricamento di risorse secondarie (immagini, script, CDN, API), redazione automatica di credenziali URL, header Authorization, cookie e token nei log, eventi e artifact, e completo isolamento del frontend Svelte da endpoint CDP grezzi e segreti interni.

- Arbitraggio esclusivo del controllo della pagina e takeover privato per Browser Studio: gestione rigorosa dell'alternanza tra controllo dell'agente e dell'utente tramite epoche di controllo crescenti (control epochs), takeover atomico al primo clic o tasto umano con bufferizzazione e invio dell'interazione una sola volta verso Chromium, interruzione immediata con errore strutturato CONTROL_INTERRUPTED di qualsiasi operazione dell'agente in corso e blocco di nuovi comandi, pulsante dedicato nella toolbar per restituire esplicitamente il controllo all'agente con nuovo snapshot della pagina, e modalità di takeover privato (attivabile manualmente o automaticamente su campi password/CAPTCHA) che continua a mostrare lo stream video all'utente nel visualizzatore locale oscurando e bonificando completamente transcript, screenshot, DOM, console e rete all'agente.
- Nuova superficie Browser nella colonna centrale (`BrowserViewer`) per Browser Studio: si apre automaticamente all'avvio del tool `browser` o all'apertura di una scheda gestita preservando lo stato dell'editor Monaco, dei file aperti e delle anteprime statiche; include toolbar con URL, navigazione (indietro, avanti, ricarica), selettore schede, modalità operativa, selettore responsive del viewport (Desktop, Tablet 768px, Mobile 390px), badge dello stato controller (Agente, Utente, Privato) e cattura istantanea dello screenshot negli appunti; renderizza lo stream video live JPEG appena i fotogrammi arrivano, con la politica «vince il fotogramma più recente» e mapping geometrico esatto delle coordinate del puntatore e dello scroll in pixel CSS nativi del viewport Chromium invariante rispetto a ridimensionamento della finestra, zoom e DPI scaling.
- Nuova chip quota contestuale al progetto attivo nella barra superiore con stili selezionabili ("Anello progressivo" e "Pill riempita"), opzione per mostrare sempre la percentuale o solo in allarme, toggle per il nome del provider e riorganizzazione della sezione «Impostazioni → Aspetto» con sincronizzazione automatica della galleria temi.
- Studio e il runtime `omp` concordano ora una capability versionata `browser-live-v1` all'avvio della sessione: e la base del futuro Browser Studio. Finche il runtime non offre il canale live non cambia nulla di visibile — il tool `browser` continua a mostrare riepilogo e screenshot come oggi — e con un runtime privo della capability Studio non tenta alcuna connessione.
- Il runtime `omp` dispone ora del broker delle sessioni browser (`BrowserSessionBroker`) e di un motore Chromium gestito sempre senza finestra desktop: isola cookie e archiviazione per singolo progetto in cartelle dedicate, indirizza le schede tramite identificativi legati alla specifica sessione di chat (evitando collisioni tra schede con lo stesso nome in conversazioni diverse), instrada l'intero controllo CDP attraverso il broker e termina i processi senza lasciare orfani.
- Canale live loopback binario e backpressure per Browser Studio: lo stream video ad alta frequenza viaggia fuori dal canale RPC tramite un formato binario compatto a lunghezza prefissata (BLF1), con gestione della memoria rigorosamente limitata e scarto deterministico dei frame obsoleti in caso di client lento, riconnessione immediata senza perdite di stato e acquisizione diretta degli screenshot alle dimensioni reali del viewport.
- Colori semaforo opzionali per la quota in «Impostazioni → Aspetto»: verde quando la quota è abbondante, giallo sotto il 30%, rosso sotto il 10% o a quota esaurita, con palette dedicate per tema chiaro e scuro. L'opzione è disattivata di default e, se non la si attiva, la chip continua a seguire i colori del tema.
- La chip quota segnala con un piccolo pallino quando una finestra più lunga (per esempio quella settimanale) è quasi esaurita mentre quella di sessione è ancora libera, senza alterare la percentuale mostrata.
- Righe dei task in coda piu leggibili con due viste selezionabili in «Impostazioni → Aspetto»: «Compatta» (predefinita) con titolo ed estratto a tutta larghezza su tre piani e tutti i badge sotto il testo, ed estratto su due righe; «Card» con ogni task come scheda separata, titolo su due righe ed estratto su tre. Vale sia per la scheda Coda sia per il cassetto globale.

### Changed
- Spostata la configurazione della disposizione finestra da «Impostazioni → Generale» a «Impostazioni → Aspetto» con nuovo selettore visuale a schede (Automatico, Orizzontale a 3 colonne, Verticale a stack) con anteprima grafica integrata, e rimossa la chip layout dalla barra superiore per alleggerire l'intestazione dell'applicazione (la scorciatoia Ctrl+Alt+L resta attiva per la commutazione rapida).

### Fixed

- Studio non si chiude più all'improvviso per colpa di una pagina web: un dialogo, un messaggio di console o il nome di un download che contenevano determinate lettere maiuscole non latine facevano terminare l'intera applicazione durante il mascheramento dei dati sensibili, con perdita del lavoro non salvato.
- Il mascheramento dei dati sensibili nei log del browser copre ora tutti i token di autorizzazione presenti in un messaggio (prima solo il primo restava nascosto e gli altri comparivano in chiaro in transcript e artifact) e si applica anche all'origine dei permessi richiesti dalla pagina.
- Il consenso alle origini remote di Browser Studio ha effetto: «Consenti per questo progetto», «Rifiuta» e «Revoca» vengono ora comunicati al runtime `omp`, che possiede l'elenco delle origini rispettato dall'agente. Prima erano scritture locali di Studio, quindi il consenso non sbloccava la navigazione, la revoca non fermava l'agente e il badge dichiarava uno stato che nessuno applicava. Con un runtime `omp` che non conosce ancora la richiesta, la decisione non viene più data per applicata: Studio lo dice esplicitamente e invita ad aggiornarlo.
- La tastiera non muore più dopo un cambio di stato della pagina: la superficie live non viene più smontata a ogni riconnessione o aggiornamento della scheda (lo stato dello stream è ora un velo sopra l'ultimo fotogramma), il focus torna alla superficie quando ricompare e il rilascio di un tasto viene sempre inoltrato, così la pagina non resta con un tasto o un modificatore premuto.
- Ogni aggiornamento della scheda (navigazione, caricamento, presa di controllo) non riapre più il canale live da zero: prima ogni evento consumava un ticket monouso, apriva una nuova sessione verso il limite di 32 e azzerava il conteggio dei tentativi di riconnessione, e all'apertura del pannello le sessioni aperte erano due invece di una.
- Un rifiuto della singola azione (dialogo già risolto, download non consentito, registrazione non attiva) non abbatte più tutto lo stream costringendo a una riconnessione completa: solo gli errori di ticket, sessione o stream chiudono il canale.
- Il takeover privato non lascia più uscire nulla della pagina: il ritaglio dell'elemento ispezionato non viene prodotto né allegato al prompt, l'ispezione è disabilitata e i dati già raccolti vengono scartati appena la modalità privata si attiva.
- Un dialogo della pagina non resta più a coprire il pannello dopo la fine della chat o la chiusura della scheda, non si può più rispondere due volte allo stesso dialogo (Escape tenuto premuto compreso) e i comandi inviati mentre il canale è giù ora lo dicono invece di non fare nulla in silenzio.
- Il semplice passaggio del puntatore sulla pagina non interrompe più il comando dell'agente: il controllo passa all'utente solo con un gesto deliberato (clic, tasto, rotellina).
- Il menu dei permessi non mostra più «Nega» come scelta attiva per permessi su cui nessuno ha ancora deciso: senza risposta della pagina lo stato mostrato è «Chiedi», come prevede il contratto.
- La finestra Companion torna ad aprirsi correttamente al clic sulla chip nella barra superiore e con la scorciatoia da tastiera: risolto il fallimento della creazione della webview nativa su Windows dovuto a parametri del browser disallineati tra le finestre, e garantito il ripristino visivo e del focus a ogni richiamo.
- Riconoscimento corretto dell'account attivo per la chip della quota: quando una conversazione impiega credenziali specifiche di un provider (es. un secondo account con residuo differente), la chip recupera puntualmente il pin dal transcript sia su chat grafica che su terminale senza fermarsi a cache vuote né perdere l'associazione al termine della generazione o alla scadenza delle sessioni recenti.
- Le barre del popover quote non si aggiornavano più dopo la prima apertura: l'animazione partiva una sola volta al montaggio, quindi un aggiornamento dei consumi a popover aperto cambiava la percentuale scritta ma non la barra. Ora barra e anello seguono il valore con la stessa animazione, in comparsa e a ogni aggiornamento.
- Le quote residue vengono ora annunciate ai lettori di schermo come indicatori di livello (con percentuale e tempo di ripristino) e non più come barre di avanzamento, che descrivevano un caricamento inesistente.
- L'anello di attenzione sulla tessera del progetto e la voce «In attesa» nella barra di stato ora compaiono sempre quando l'agente fa una domanda: se la richiesta arrivava prima dell'evento del tool `ask` — cosa che succede a intervalli casuali — lo stato veniva subito riportato a «In esecuzione», la tessera restava senza anello e l'allerta sull'icona dell'app veniva azzerata pur avendo già inviato la notifica di sistema.
- Studio non resta più bloccato con tutti i pannelli in caricamento all'avvio: la sincronizzazione della finestra Companion riscriveva l'elenco delle richieste di attenzione a ogni passata anche quando non era cambiato nulla, e siccome quella scrittura avveniva dentro l'effetto che rilegge lo stesso elenco, l'effetto si richiamava da solo fino a interrompere il disegno dell'interfaccia. Ora si scrive soltanto quando lo stato cambia davvero.
- Risolta l'animazione anomala sul pulsante «Verifica Modelli» in «Impostazioni → Modelli»: durante il controllo la lente d'ingrandimento viene ora sostituita da un indicatore di caricamento circolare dedicato, evitando la rotazione impropria dell'icona statica.
- Corretto il ritaglio (clipping) degli anelli di focus da tastiera in tutta l'applicazione: le tessere del selettore temi, i pulsanti della barra della finestra, le schede aperte, le righe della cronologia sessioni e i menu contestuali utilizzano ora anelli interni (inset) o margini perimetrali dedicati per garantire che l'indicatore di fuoco non venga mai tagliato dai bordi dei contenitori a scorrimento, e ripristinato l'indicatore visivo di focus da tastiera sui toggle switch e sui menu a discesa dei modelli.
- Nomi dei provider corretti nel menu di selezione agente/modello: i modelli pubblicati da un gateway con identificativi del tipo `provider/modello` non vengono piu confusi con quelli del provider nativo, e ruoli, fallback e cassetto del ciclo rapido mostrano il provider giusto.
- I percorsi file emessi dall'assistente come blocchi di codice (fenced code block) vengono ora renderizzati come chip compatti e cliccabili per aprirli direttamente nell'editor (con supporto per elenchi multi-riga e pulsante di copia dedicato), risolvendo percorsi complessi e numeri di riga tramite `resolve_project_file`.
- Riconoscimento intelligente delle nuove versioni dei modelli nella stessa famiglia (es. passaggio da Gemini 3.7 Flash a Gemini 3.8 Flash): la verifica aggiornamenti rinfresca ora automaticamente il catalogo, rispetta i ruoli attivi nel modal impostazioni anche prima del salvataggio, normalizza i formati di numerazione e preview ed evita che le date di snapshot prevalgano sulla versione semantica.
- Rimosso l'anello di focus (outline ring) indesiderato sulle righe dell'albero file e sulla cartella radice all'apertura dell'applicazione, allineando lo stile di focus da tastiera all'evidenziazione di sfondo.
- La chip quota mostrava una percentuale che non corrispondeva alla finestra in corso: con la finestra Anthropic di 5 ore intatta al 100% la barra si fermava a due terzi perché stava riportando la finestra di 7 giorni. Ora barra e percentuale si riferiscono sempre alla finestra più breve, cioè quella che limita il lavoro in quel momento; se una finestra qualsiasi risulta esaurita la chip lo dichiara, perché in quel caso le richieste vengono comunque rifiutate.
- La chip e il popover della quota riempivano le barre in direzioni opposte: la chip indicava la quota disponibile, il popover quella consumata. Ora entrambe si riempiono con la quota ancora disponibile e si svuotano man mano che la si consuma.
- Con più account dello stesso provider la quota mostrata poteva appartenere a un account diverso da quello effettivamente in uso, e l'etichetta «In uso da» compariva su tutti gli account del provider. Studio riconosce ora l'account che la sessione sta realmente utilizzando.
- Sui provider che raggruppano più famiglie di modelli (come Google Antigravity, che tiene contatori separati per Gemini, Claude e GPT) la chip mostra ora il contatore della famiglia del modello in uso, invece del più basso fra tutti.
- La chip non segnala più "Quota esaurita" quando un account inutilizzato ha una finestra esaurita ma un altro account dello stesso provider ha ancora quota disponibile.
## [1.4.0] - 2026-09-02

### Added

- Scelta immediata della modalità di accodamento al momento dell'invio: durante lo streaming dell'agente il pulsante di invio si sdoppia (split button) per inviare con il comportamento predefinito o aprire il menu a tendina e forzare la modalità Steer o Follow-up, con scorciatoie da tastiera `Invio` (modalità predefinita) e `Alt+Invio` (modalità opposta).
- Nuove preferenze di accodamento in «Impostazioni → Generali» per scegliere il comportamento di invio predefinito (Steer o Follow-up), le modalità di estrazione dei messaggi (singolo o tutti insieme) e la modalità di interruzione.
- Pulsante "Nuova chat" nell'intestazione della colonna destra, con scorciatoia `Alt+N`.
- Il popover della quota può mostrare anche provider che `omp` non sa interrogare da solo (per esempio quelli aggiunti da un plugin): basta descrivere la sorgente in un file JSON dentro `%LOCALAPPDATA%/omp-studio/usage-sources/` indicando il comando da eseguire, e le sue quote compaiono accanto alle altre. Senza quella cartella nulla cambia.

### Changed

- I chip dei messaggi in coda nella chat sono ora badge informativi di sola lettura con spiegazione contestuale, rispecchiando con chiarezza che i messaggi già presi in carico da `omp` non possono essere modificati né riordinati.

### Removed

- Rimosso il popover di configurazione della coda con icona a ingranaggio dal campo di scrittura della chat e le scorciatoie `Alt+Q` e `Alt+S`, sostituite dalle impostazioni generali e dalla selezione rapida all'invio.
- Rimossa la scorciatoia orfana non funzionante `Alt+Q Opzioni coda` dallo stato vuoto della colonna dei task.

### Fixed

- Sincronizzazione affidabile del focus e digitazione diretta nella chat: il cursore animato (smooth cursor) si spegne tempestivamente quando la finestra o l'applicazione perde il focus evitando falsi lampeggi a vuoto, l'intera area del riquadro di input trasferisce il focus alla casella di scrittura al clic, la digitazione non intercetta i tasti quando sono aperti modali o dialoghi preservando l'uso della barra spaziatrice sugli elementi interattivi, e la posizione del cursore resta allineata durante lo scorrimento.
- Completamento affidabile delle scelte multiple con opzione personalizzata («Altro»): la risposta a testo libero su domande a scelta multipla viene instradata con il passo di chiusura corretto preservando l'esecuzione dell'intero piano di risposte per tutte le domande del wizard.
- Caricamento coalescente dei modelli e provider: l'inizializzazione in background elimina le chiamate concorrenti duplicate a `omp models` all'avvio dell'applicazione e azzera i cicli reattivi di ricarica in caso di errore.
- Sicurezza e robustezza delle sorgenti di quota: confinamento rigoroso dei percorsi con fallback protetto in caso di variabili d'ambiente vuote, limitazione a flusso del buffer di output dei processi figli e validazione difensiva dei valori numerici nel popover delle quote.
- Modulo unico e navigazione libera per le domande multiple dell'agente (`ask`): la card riceve ed espone tutte le domande fin dalla prima richiesta grazie all'arricchimento bidirezionale immediato all'arrivo degli argomenti del tool, consentendo di spostarsi liberamente avanti e indietro tra i passaggi e di verificare il riepilogo prima dell'invio definitivo, azzerando le card frammentate e la perdita di navigazione sulle domande precedenti.
- Preservazione delle note nelle scelte multiple e validazione rigorosa della coda di consegna: l'aggiunta di note a risposte a scelta multipla viene instradata correttamente senza generare opzioni fantasma per l'agente, e i passi automatici in coda vengono verificati per metodo, firma delle opzioni e identificativo di chiamata prima di essere consegnati a `omp`, arrestando la sequenza con avviso chiaro in caso di disallineamento.
- I menu dei modelli mostrano le capacità come icone: accanto a ogni modello compaiono la finestra di contesto, l'occhio per il supporto alle immagini e il simbolo del ragionamento esteso, con i livelli di sforzo nel suggerimento. Prima l'elenco aperto scriveva «Vision» e «Reasoning» a parole solo nel selettore del task, e nel menu rapido della chat non diceva nulla.
- Le opzioni avanzate del task restano raggiungibili anche con un prompt lungo: quando la casella di testo cresce, il corpo dell'editor scorre invece di tagliare l'accordion, quindi le ultime modalità tornano selezionabili.
- I menu a comparsa non vengono più tagliati: selettore del modello, menu di assegnazione ai ruoli del catalogo, menu «Aggiungi provider» e i menu di ruolo, modello, thinking e modalità di invio della chat si aprono sopra tutto il resto, si ribaltano quando manca spazio sotto e scorrono al proprio interno.
- Le riserve dei ruoli, il modello primario, il ciclo rapido e il modello dei suggerimenti propongono soltanto i modelli dei provider effettivamente configurati e abilitati, non l'intero catalogo di OMP.
- I suggerimenti AI per i ruoli non propongono più modelli di provider che non hai: la validazione avviene sull'elenco realmente disponibile e i provider personalizzati definiti in `models.json` (compresi i server locali) ora vengono inclusi invece di essere sempre esclusi.
- Pannelli e liste ad altezza vincolata scorrono invece di troncare il contenuto: elenco ruoli e dettaglio ruolo, elenco provider e dettaglio provider, cassetto del ciclo rapido, pannello e cassetto dei subagenti, selettore di progetto e popover delle quote.
## [1.3.0] - 2026-09-01

### Added

- Supporto completo alla compilazione e distribuzione per sistemi Linux (x86_64): generazione automatica dei pacchetti Debian (`.deb`) e portabili universali (`.AppImage`) nei canali Nightly e Release stabili di GitHub Actions con promozione candidate senza ricompilazione, script di build locale e ottimizzazione del fallback shell POSIX.
- I suggerimenti di risposta nel composer: chip cliccabili sopra il campo di scrittura che precompilano il prompt con un click o con Alt+1, Alt+2, Alt+3; l'invio resta un tuo gesto esplicito.
- La nuova sezione «Suggerimenti» delle impostazioni per creare, modificare, riordinare, nascondere o ripristinare i suggerimenti fissi.
- I suggerimenti generati dal modello leggero al termine di ogni risposta dell'agente, che leggono l'ultimo messaggio e propongono fino a tre risposte pronte; disattivati per impostazione predefinita, con scelta del modello e del limite.
- Ricerca fuzzy nel filetree di progetto: barra di ricerca sempre accessibile in cima al pannello FILE con filtro istantaneo, evidenziazione dei caratteri corrispondenti nel nome e percorso del file, navigazione rapida da tastiera (Frecce, Invio, Esc) e menu contestuale sui risultati.
- Direttive e modalità del task completamente personalizzabili: nuova libreria in «Impostazioni → Task & Agenti» per creare, modificare, riordinare, nascondere o ripristinare le modalità di prompt (inclusi i preset Piano, Discussione, Minimale e Ricerca), impostandone il posizionamento prima o dopo il testo principale.
- Assistente AI per le direttive: generazione guidata di nuove modalità da una descrizione in linguaggio naturale, miglioramento e affinamento del prompt con anteprima delle modifiche e analisi su richiesta delle ricorrenze nei prompt recenti del progetto per suggerire nuove direttive utili.
- Snapshot deterministici e aggiornamento controllato: ogni task in coda congela la versione esatta delle direttive al momento della creazione, con avviso visivo e pulsante «Aggiorna» quando la libreria contiene una versione più recente.
- Nuova sezione «Aspetto» nel modale Impostazioni con galleria visiva a griglia di tutti i temi disponibili (scuri e chiari), ricerca in tempo reale, anteprima grafica con campioni di colore (sfondo, accento, testo) e indicatore del tema attivo con applicazione immediata.
- Gestione avanzata dei provider e supporto completo ai plugin: la sezione «Impostazioni → Modelli → Provider» adotta un layout a due colonne che rileva dinamicamente tutti i provider built-in, plugin (come Command Code) e custom, mostrando lo stato di abilitazione, il conteggio dei modelli disponibili e gli account associati.
- Gestione multi-account con identificativi e disconnessione selettiva: visualizzazione trasparente di email, ID account e organizzazione/piano per ogni credenziale memorizzata, con possibilità di disconnettere singoli account tramite dialogo di conferma protetto senza invalidare l'intero provider.
- Catalogo modelli basato sui modelli realmente disponibili: la scheda «Catalogo» organizza i modelli per provider con badge contestuali (finestra di contesto, token massimi di output, reasoning con livelli di thinking e costi), filtri rapidi (Vision, Reasoning, Gratis), ricerca full-text e aggiornamento mirato del catalogo.
- Il terminale dice cosa sta facendo mentre parte: durante l'avvio dell'ambiente compare una riga di attesa attenuata al posto del riquadro nero, con testo diverso a seconda del contesto (avvio, ripresa di una sessione, configurazione guidata). Sparisce da sé al primo output e, se l'ambiente non risponde entro dieci secondi, lascia il posto a un avviso con l'indicazione di cosa verificare.
- Anteprima dei file apribile e chiudibile: per Markdown e SVG l'editor mostra un selettore a tre stati nella barra superiore (solo codice, codice e anteprima affiancate, solo anteprima) che ricorda la scelta scheda per scheda. `Ctrl+Shift+V` cicla tra le tre viste.
- Le schede dell'editor si riordinano trascinandole, si chiudono col clic centrale del mouse, scorrono con la rotellina e mostrano le frecce di scorrimento quando i file aperti non stanno nella barra; la scheda attiva resta sempre in vista.
- Nuova voce «Chiudi tutti» nel menu contestuale delle schede, con scorciatoia `Ctrl+Shift+W`.

### Changed

- Popover della quota d'utilizzo: l'indicazione dei progetti attivi per ciascun provider mostra ora direttamente il solo nome del progetto (es. «ContrattiImmobili»), eliminando il prefisso ridondante dell'applicativo («OMP Studio»).
- Disattivata l'espansione automatica dell'accordion e delle card dei tool in caso di errore: i passaggi rimangono compatti e sotto l'accordion chiuso compare un microcopy che indica il tool fallito e la breve descrizione del motivo, lasciando l'apertura completa al clic manuale.
- Ottimizzati i tempi di compilazione e pubblicazione: adozione di Thin LTO e generazione di codice parallela nel profilo Rust release, eliminazione dei chunk ridondanti nella build Vite frontend e introduzione della cache delle dipendenze Rust (rust-cache) nei workflow GitHub Actions, riducendo drasticamente i tempi di build locali e cloud.
- Rimossa la barra di evidenziazione sinistra e il testo in grassetto sulla voce di sezione attiva nella colonna sinistra della finestra Impostazioni, per una navigazione più pulita e uniforme.
- Spostata la selezione del tema dalla barra superiore (TopBar) alla nuova sezione dedicata nelle Impostazioni, rimuovendo il badge e il popover galleggiante per una barra più pulita ed essenziale.
- I controlli di scelta singola (radio button) in tutta l'applicazione sono stati ridisegnati con uno stile personalizzato coerente con il tema attivo (anello reattivo e punto interno centrato nel colore del brand), rinnovando il selettore del canale aggiornamenti (nelle impostazioni generali e nel dialogo di aggiornamento dalla barra inferiore, con schede dedicate e badge «Consigliato»/«Anteprima») e le opzioni di ordinamento della barra dei progetti.
- Semplificata la descrizione dell'opzione di ordinamento «Ultimo aperto» nelle impostazioni della barra progetti, rimuovendo il prefisso ridondante «Comportamento storico:».
- Le schede dell'editor non hanno più il pulsante «Diff» dentro la linguetta: il confronto con HEAD è ora un'icona nella barra superiore, attiva solo sul file in primo piano, e resta nel menu contestuale della scheda come «Confronta con HEAD». La linguetta mostra il nome del file in corsivo quando ci sono modifiche non salvate e sostituisce il pallino con il pulsante di chiusura al passaggio del mouse, così la sua larghezza non cambia mai; la scheda attiva è segnata da una barra colorata in alto.
- L'anteprima Markdown dell'editor usa lo stesso motore della chat: tabelle, blocchi di codice con colorazione della sintassi, elenchi annidati, link e citazioni sono resi correttamente, dove prima venivano ignorati.

- I comandi slash `/login` e `/logout` supportano l'indicazione opzionale del provider (es. `/login anthropic`, `/logout openai-codex`) per aprire direttamente la scheda Provider con il provider di destinazione pre-selezionato.

### Fixed
- Confinamento e sicurezza delle operazioni file: bloccata la creazione o rinomina di percorsi con prefissi di disco Windows (`C:`) o componenti non normali al di fuori della radice di progetto, con protezione deterministica contro la perdita accidentale di file.
- Ricerca file resiliente a caratteri Unicode: il fuzzy matching gestisce correttamente l'espansione a lunghezza variabile dei caratteri minuscoli (es. `İ`), eliminando i crash per indice fuori limite e garantendo l'evidenziazione esatta dei caratteri corrispondenti.
- Navigazione ad albero accessibile da tastiera: abilitata l'esplorazione completa del file tree tramite standard ARIA (`role="tree"`, `role="treeitem"`, `aria-expanded`, roving tabindex) con navigazione fluida (`Frecce Su/Giù/Destra/Sinistra`, `Home`, `End`, `Invio`) e visualizzazione chiara dell'errore in caso di mancato spostamento nel Cestino.
- Salvataggio protetto delle impostazioni e delle API key: le scritture atomiche su macOS e Linux preservano i permessi restrittivi `0600` prevenendo l'esposizione accidentale delle credenziali nel filesystem locale.
- Strumento `studio_preview` vincolato a permessi di scrittura e anti-traversal: registrazione con approvazione esplicita (`approval: "write"`), rifiuto di symlink su `.gitignore` o cartella `proto/` e restituzione immediata degli errori di salvataggio del prototipo.
- Ripristinato lo scorrimento dello storico nella chat: il pulsante «Carica precedenti» torna a mostrare le entry nascoste a blocchi di 300 preservando la posizione di lettura corrente senza salti di viewport.
- Unificato l'ascolto delle scorciatoie globali: premere `Alt+H`, `Alt+K` o `F1` dalla chat, dal terminale o dall'editor apre la guida scorciatoie con un solo tocco senza chiusure immediate per doppi toggle concorrenti.
- Aggiornamento mirato dei modelli senza troncamento: il comando di ricaricamento per singolo provider preserva i modelli degli altri provider attivi, mantenendo stabili i ruoli configurati e i cicli veloci.
- Integrità della pipeline e verifica delle firme: ripristinato il comando di firma Authenticode per i binari ed installer Windows, isolamento deterministico della versione Node nel gate di qualità, e staging piatto degli asset multipiattaforma per garantire la coerenza dei checksum SHA-256 su Windows, macOS e Linux.
- Coerenza visiva dei controlli finestra su Linux: la barra superiore disattiva i controlli personalizzati di stile Windows su distribuzioni Linux preservando le decorazioni native GTK/sistema.
- Le immagini PNG, JPEG, GIF, WebP, BMP e ICO tornano visibili nell'editor: il visualizzatore non usa più il protocollo `asset:` di Tauri, disabilitato di default e limitato a percorsi fissi, ma legge i byte del file e li mostra da un blob locale. Quando la lettura fallisce compare un messaggio con il motivo, al posto del riquadro vuoto senza spiegazioni.
- `Ctrl+W` e `Ctrl+F4` chiudono di nuovo la scheda del file: prima funzionavano solo col cursore dentro l'area di testo e smettevano del tutto dopo il primo passaggio tra un file con anteprima e un file di codice. Ora valgono in tutta la finestra, tranne nel terminale (dove `Ctrl+W` cancella la parola nella shell) e nei campi di testo, e con nessun file aperto non chiudono la finestra. Lo stesso vale per `Ctrl+S`, che era colpito dal medesimo difetto.
- Tornano attivi gli strumenti dell'agente forniti da Studio (`studio_diagram`, `studio_preview` e `project_tasks`, con il comando `/tasks`): all'avvio del terminale le due estensioni non venivano più caricate e comparivano gli avvisi «Failed to load extension … Type.String is not a function» e «Type.Literal is not a function», perché la nuova versione di omp ha cambiato il modo in cui espone il costruttore degli schemi. Aggiornato anche il formato dei risultati dei tool, che altrimenti sarebbero stati scartati con «Tool returned an invalid result».
- Riordino schede progetto tramite trascinamento (drag & drop): ripristinato il trascinamento delle tessere dei progetti nella barra superiore quando l'ordinamento è impostato su «Manuale», risolvendo il mancato avvio del drag e il conflitto con la finestra su WebView2/Chromium.
- Ripristinato il funzionamento del comando slash `/compact` e `/handoff` dalla chat grafica: risolto il blocco della palette comandi all'invio, aggiunto il feedback visivo di compattazione in corso con riga animata, aggiornamento immediato del transcript e del conteggio token al termine, e messaggi di avviso chiari quando la cronologia è troppo breve.
- Dialogo aggiornamenti compatto per il canale Nightly: abbreviata la nomenclatura dei build ID e resa reattiva la visualizzazione delle versioni nel modale di aggiornamento, evitando lo scorrimento orizzontale.
- Le domande dell'agente (`ask`) tornano a rispondere ai clic: cambiare opzione dopo la prima scelta non aveva più effetto, la spunta restava sull'opzione iniziale e l'agente riceveva una risposta diversa da quella scelta.
- Le frecce `Su`/`Giù` nelle domande a scelta singola spostano la risposta e non solo l'anello di fuoco: prima si poteva scorrere fino all'opzione desiderata e confermare, mentre all'agente veniva inviata l'opzione consigliata.
- Nelle sequenze di più domande la card mostra la domanda che l'agente sta effettivamente chiedendo, con «Domanda 2 di 3» e il pulsante `Avanti` al posto di `Conferma`: prima la prima domanda veniva riproposta una seconda volta e le risposte finivano sfalsate di una posizione.
- Le risposte a scelta multipla di una singola domanda vengono inviate per intero: prima veniva spedita solo la prima spunta e la stessa domanda si ripresentava.
- `Invio` su una domanda a scelta multipla non svuota più la card lasciando l'agente in attesa.
- Riprendere una chat dallo storico subito dopo l'avvio di Studio non lascia più la conversazione vuota: cliccare una sessione mentre il processo del progetto stava ancora partendo ne avviava un secondo, la chat si insediava su quello sbagliato (una sessione nuova, senza messaggi) e i messaggi non comparivano mai, benché l'agente rispondesse conoscendo tutto lo storico. Ora la ripresa scelta dall'utente ha la precedenza, il processo superato viene chiuso invece di restare vivo in background e il transcript viene ricostruito a ogni nuovo agganciamento.
- Nelle domande a più risposte le altre domande non risultano più «ok» prima di essere lette: l'opzione consigliata resta pre-selezionata come proposta, ma vale come risposta solo dopo che la domanda è stata aperta. Il riepilogo indica le domande ancora da vedere e l'invio resta bloccato finché ne manca una, così non partono più scelte mai viste dall'utente.
- Le domande già inviate di una sequenza `ask` restano visibili nella barra dei passaggi, contrassegnate come «inviata» e non modificabili: prima sparivano del tutto e la numerazione delle domande rimaste risultava incomprensibile.
## [1.2.1] - 2026-08-28

### Added

- Caricamenti animati e reveal fluido delle sessioni: spinner di caricamento e ingresso graduale (staggered) delle voci nello storico delle sessioni, micro-indicatore durante la ricerca e scheletro animato (skeleton stream) con transizione morbida durante la ripresa o apertura di una sessione nella chat GUI.
- Nuova sezione «Accessibilità» nelle Impostazioni con interruttore per disattivare animazioni e transizioni dell'interfaccia, garantendo una risposta visiva istantanea e a basso consumo di risorse.
- Indicatori di caricamento e transizioni graduali nel pannello Git (stato del repository e commit recenti) e nella scheda Regole durante l'analisi dell'attrito.
- Cursore fluido e animato (smooth cursor) nella casella di testo della chat della GUI: scorrimento morbido e reattivo durante la digitazione, navigazione tra i caratteri o selezione, con respiro/lampeggio morbido a riposo e rispetto delle preferenze di movimento ridotto del sistema.
- Nuovo wizard interattivo per le domande dell'agente (`ask`): navigazione a schede tra domande multiple (`Freccia Sinistra/Destra`), aggiunta di note o specifiche opzionali a qualsiasi risposta (`N`), spunte a casella per le scelte multiple con stato visivo immediato e schermata finale di riepilogo per verificare tutte le risposte prima dell'invio.
- Il renderer dello storico del tool `ask` nella chat mostra tutte le domande poste con le relative scelte selezionate, le risposte personalizzate e le note dell'utente.
- Il pannello di un progetto si apre anche col **click destro** sulla tessera (o col tasto `Menu`): resta fissato finché non scegli un comando, premi `Esc` o clicchi fuori. Il menu contestuale della WebView, con voci come «Ricarica» e «Stampa», non compare più da nessuna parte dell'app tranne nei campi di testo, nell'editor e nel terminale, dove serve per copiare e incollare.
- Menu contestuale tematizzato uniforme in tutta l'applicazione: click destro nei campi di testo, nell'editor di codice, nel terminale e nell'albero dei file apre un menu coerente con il tema attivo, con icone, scorciatoie di sistema (`Ctrl+Z`, `Ctrl+Y`, `Ctrl+X`, `Ctrl+C`, `Ctrl+V`, `Ctrl+A`, `Ctrl+S`, `Ctrl+W`) e navigazione completa da tastiera (`Freccia Giù/Su`, `Home`, `End`, `Invio`, `Esc`).
- Gestione file e cartelle dall'albero: creazione rapida inline di nuovi file e cartelle, rinomina e spostamento nel Cestino con aggiornamento immediato delle schede aperte nell'editor, sincronizzazione dei badge Git e protezione contro la perdita di modifiche non salvate.
- Menu contestuale sulle schede dell'editor per salvare, aprire il diff, copiare il percorso, mostrare il file nel file manager di sistema (Esplora file / Finder), chiudere la scheda o chiudere tutte le altre.
- Nuove azioni nel pannello del progetto: copia percorso, apri nel terminale, apri nell'editor esterno, nuovo task, interruttore dell'avvio automatico dei task, spostamento della tessera e chiusura degli altri progetti.
- Il pannello dice in una riga cosa sta facendo l'agente e, quando un task in coda non può partire, il motivo per cui non parte.
- Nuova opzione «Larghezza chat» nelle impostazioni generali: permette di scegliere tra il layout centrato con margini bilanciati per la leggibilità e il layout a tutta colonna.
- Nuova scheda **Regole** nel pannello AGENTE: elenca i file di contesto del progetto (`AGENTS.md`, `.omp/rules/*.md`, `CLAUDE.md`, `GEMINI.md`) e le skill disponibili, di progetto e globali, con nome, comando `/nome` e descrizione. Un click apre il file nell'editor; le skill fuori dal progetto si mostrano nel file manager. Se il progetto non ha `AGENTS.md`, un pulsante lo crea con uno scheletro e lo apre subito.
- La scheda Regole segnala le correzioni che ti tocca ripetere: quando lo storico locale mostra due o più volte la stessa richiesta (eseguire i test, verificare la build, non toccare file estranei), propone la regola corrispondente da aggiungere ad `AGENTS.md`, con l'anteprima esatta delle righe e i pulsanti Applica, Modifica e Ignora. Una proposta per volta, un contatore sulla scheda, e nessuna scrittura senza il tuo click.
- L'editor dei task propone i modelli usati più spesso nel progetto: i chip «Usati spesso» ricordano le coppie modello + sforzo di ragionamento delle esecuzioni recenti e le applicano con un click.
- Sotto il modello scelto compare cosa costa usarlo: la quota residua del provider con le finestre e gli orari di ripristino nel tooltip se è un abbonamento, il prezzo per milione di token se è a consumo, più un avviso quando lo stesso modello è già al lavoro in un altro progetto.

### Changed

- Il riepilogo delle scorciatoie da tastiera (`Alt+H`, `Alt+K`, `F1`) è ora un modale globale di Studio disponibile ovunque (GUI, Terminale, Editor, Barra), ridisegnato su due colonne bilanciate con altezza contenuta, ricerca in tempo reale e chiusura immediata con `Esc`.
- Tutte le icone di Studio vengono da un unico set disegnato (Lucide) al posto delle emoji del sistema: stesso tratto, stessa dimensione e stesso colore del tema su Windows e su macOS.
- Il colore di un progetto si sceglie da una striscia di tinte resa con i colori del tema: ogni tinta mostrata è esattamente quella che prenderà la tessera. Spariti il pallino arcobaleno e il selettore di colori del browser, che promettevano sedici milioni di colori per poi conservarne uno su quarantamila.
- La selezione a scelta multipla nel tool `ask` sostituisce la voce tecnica «Done selecting» con un pulsante dedicato «Conferma selezione» e permette di selezionare le opzioni con `Spazio` e confermare con `Invio`.
- I pallini delle tinte predefinite mostrano il colore reale della tessera nel tema attivo, non più una tonalità fissa diversa dal risultato.
- La tessera del progetto non mostra più il tooltip col nome: nome e percorso sono già nel pannello.
- Il pannello del progetto ha una larghezza fissa: con task in coda dai prompt lunghi non si allarga più oltre il bordo dello schermo.
- Il pannello non viene più tagliato dalla barra dei progetti, si ribalta verso l'alto quando in basso non c'è spazio e resta agganciato alla tessera anche facendo scorrere la barra.
- Il pannello aperto col click destro è navigabile da tastiera e chiude restituendo il fuoco alla tessera.
- Lo slider dello sforzo di ragionamento è una pillola col riempimento nel colore del tema: i pallini dei livelli non hanno più le etichette e attirano magneticamente il pomello durante il trascinamento.
- Il chip dello slider di ragionamento mostra unicamente l'identificativo del livello (minimal, low, medium, high, xhigh, max, auto, off), rimuovendo il conteggio e i riferimenti numerici ai token dedicati.
- Nell'editor di un nuovo task il modello e lo sforzo di ragionamento mostrano subito quelli del ruolo predefinito, invece di restare vuoti finché non si ritocca il ruolo.
- La barra dei progetti è stata rifatta: ogni tessera mostra un punto nel colore del progetto e la sua sigla, e il progetto aperto allarga la propria tessera per scrivere il nome per intero. Il colore identifica sempre tutti i progetti, anche quelli chiusi, e non c'è più nessun rettangolo colorato pieno in cima allo schermo.
- Il nome del progetto attivo non è più scritto al centro della barra: è dentro la sua tessera, scritto una volta sola.
- Cambia il segnale di stato sulle tessere: pulsa l'anello ambra del progetto che **aspetta una risposta**, mentre «sta lavorando» si legge dal punto pieno e dalla sigla accesa, più un piccolo arco che gira sulla tessera aperta. Prima si muoveva ogni progetto al lavoro e restava fermo proprio quello che aveva bisogno di te.
- Un progetto senza agente aperto sbiadisce: punto neutro e sigla tenue, senza sparire dalla barra.
- A ogni cambio di stato dell'agente la tessera lampeggia una volta nel colore del progetto: te ne accorgi con la coda dell'occhio anche mentre leggi il terminale.
- Il contatore dei task in coda è dentro la tessera del progetto aperto invece di essere un bollino sovrapposto: resta nei quattro stili di sempre, e il totale su tutti i progetti continua a essere nel chip «Coda».
- L'impostazione «Puntino di stato agente» si chiama «Segno di stato agente» e accende o spegne i due anelli di stato; «Etichetta tessera» diventa «Nome sulle tessere» e sceglie se il nome del progetto compare solo sulla tessera aperta o su tutte.
- L'elenco dei modelli nell'editor dei task contiene solo quelli davvero utilizzabili con le credenziali configurate, interrogando direttamente `omp`, invece dell'intero catalogo scaricato dai provider.
- Il modello selezionato si legge a colpo d'occhio: provider sopra, nome del modello sotto, e tre icone per finestra di contesto, immagini e ragionamento al posto delle etichette testuali.
- Modello e sforzo di ragionamento scelti in un task vengono applicati davvero alla sessione della chat grafica: se il modello richiesto non è disponibile il task resta in coda con l'errore, invece di partire in silenzio con un altro modello.
- Sulla superficie terminale la configurazione del task viene verificata prima di lanciarlo: se la sessione di `omp` usa un altro modello il task resta in coda spiegando cosa allineare, perché il terminale non ha alcun comando per cambiare modello a una sessione.

### Fixed

- L'installazione guidata di `omp` verifica obbligatoriamente l'impronta crittografica SHA-256 ufficiale prima di sostituire il binario: se il controllo fallisce o l'impronta non è disponibile, l'eseguibile esistente resta intatto.
- Salvataggio sicuro e atomico della configurazione dei modelli e dei provider: la scrittura conserva tutti i campi non gestiti direttamente da Studio e previene la corruzione del file in caso di spegnimento o errore di I/O.
- Finestra nativa e barra superiore ottimizzate per macOS: ripristinati i pulsanti semaforo di sistema nel rispetto delle convenzioni di Apple, eliminando i controlli duplicati di stile Windows e garantendo l'area di trascinamento corretta.
- Corretta l'installazione del font Nerd su macOS nella cartella `~/Library/Fonts`, rendendolo disponibile alle shell esterne senza richiedere utility Linux.
- Il primo avvio guidato attende il caricamento dei progetti salvati prima di decidere se aprirsi, evitando la comparsa del wizard per gli utenti che hanno già progetti configurati.
- Nelle domande dell'agente (`ask`) è ora richiesta una scelta esplicita per ciascun passaggio: eliminato qualsiasi ripiego automatico sulla prima opzione e disabilitato l'avanzamento per risposte personalizzate vuote.
- Le risposte del wizard delle domande vengono associate in modo rigido alla specifica richiesta in corso, prevenendo l'applicazione accidentale di risposte residue a richieste successive.
- Apertura sicura di editor e terminali esterni: i percorsi dei progetti vengono passati come argomenti strutturati senza interpreti di comandi intermedi, e i link esterni sono vincolati a protocolli web autorizzati (`https:`, `http:`, `mailto:`).
- Supporto alla rinomina di file e cartelle con sola variazione di maiuscole/minuscole (es. `appunti.txt` → `Appunti.txt`) su filesystem APFS di macOS.
- Scrittura atomica e protetta della coda dei task `.omp/tasks.json`, azzerando il rischio di perdita di dati durante modifiche concorrenti.
- Riconoscimento resiliente degli errori di sessione non trovata da parte di `omp`, ripristinando correttamente la chat anche con formattazioni di testo eterogenee.
- Navigazione da tastiera accessibile con standard ARIA (`role="listbox"`, `role="tablist"`, `role="tree"`) nel wizard delle domande, nella barra dei progetti e nell'albero dei file.
- Ottimizzazione dei tempi di avvio e delle dimensioni del bundle iniziale: Monaco Editor e Mermaid vengono caricati in memoria su richiesta solo quando le rispettive superfici sono visualizzate.
- Aggiornate le dipendenze di sicurezza del frontend e azzerate le vulnerabilità nel runtime applicativo.
- Aprendo il selettore del tema o il menu di ordinamento della barra superiore la finestra di Studio non diventa più tutta grigia: il velo sotto questi popover era un pulsante a piena finestra che ereditava lo sfondo grigio e la cornice del sistema. Stessa correzione per il selettore progetto e il cassetto della coda.
- Passando dalla chat grafica al terminale (o viceversa) con una sessione ancora senza messaggi non compare più una shell nuda con «Session not found»: una sessione viene ripresa solo se ha davvero un transcript su disco, altrimenti la superficie ne apre una nuova.
- Rimosso il limite rigido di 65 caratteri sui paragrafi Markdown della chat, che causava l'andata a capo anticipata del testo lasciando spazio vuoto solo a destra rispetto alle card dei tool.
- Lo storico delle sessioni si apre in un istante invece che dopo oltre un minuto: Studio leggeva l'inizio di ogni transcript di ogni progetto (centinaia di file, decine di megabyte) per capire a quale progetto appartenesse; adesso ne legge la sola riga di intestazione e la tiene a mente.
- Cambiando progetto la colonna delle sessioni non mostra più, per un istante, lo storico del progetto precedente: la risposta arrivata in ritardo viene scartata e l'elenco vecchio sparisce subito.
- Riprendere una sessione dallo storico nella chat grafica torna a funzionare: la chat non resta più su «OMP in avvio...» con il transcript vuoto, ma ricarica davvero i messaggi della sessione ripresa. Stesso rimedio per il passaggio tra TERMINAL e GUI.
## [1.2.0] - 2026-08-26

### Added

- I task di ogni progetto vivono in `.omp/tasks.json` dentro il progetto stesso: restano accanto al codice, si escludono da git da soli e i task già presenti in Studio vengono migrati automaticamente.
- Studio e il terminale condividono la stessa coda in tempo reale: ciò che aggiungi da una parte compare subito dall'altra, senza conflitti di scrittura.
- Nuovo comando `/tasks` nel terminale: overlay a schermo intero per scorrere i task con le frecce, cambiarne lo stato con `Spazio`, aggiungerne con `A`, eliminarne con `D`, riordinarli con `J`/`K` e avviarli con `Invio`.
- L'agente gestisce la coda del progetto da sé con il nuovo strumento `project_tasks` (elenco, aggiunta, modifica, eliminazione, riordino), disponibile in tutte le sessioni.
- I task hanno stati reali — in corso, completato, abbandonato — con indicatori visibili nel pannello agente e nel cassetto delle code.
- Nuovo editor dei task a sezioni: prompt al centro, scelta del profilo di ruolo (`smol`, `default`, `slow`, `plan`, personalizzato), regolazione dello sforzo di ragionamento e pulsanti «Salva e chiudi» (`Esc`) e «Salva e avvia subito» (`Ctrl+Invio`).
- Direttive rapide per i task: Modalità Piano, Discussione & Requisiti, Soluzione Minimale e Ricerca Online, con inclusione facoltativa del contesto dell'editor (file aperti, selezione, posizione del cursore).
- Allegati visivi nei prompt: incolla uno screenshot con `Ctrl+V`, trascina un file o scegline uno dal pulsante, sia nell'editor dei task sia nella chat.
- Completamento automatico dei comandi `/` con l'elenco delle skill installate, distinguendo i comandi di Studio da quelli dell'agente.
- Vista unica delle code di tutti i progetti (`Ctrl+Alt+T`, o il chip in barra col totale dei task in attesa): avvii il prompt di un altro progetto senza cambiare workspace e vedi il motivo quando un progetto non è pronto.
- Avvio automatico dei task in coda, attivabile progetto per progetto, che parte solo quando l'agente è davvero pronto.
- Barra dei progetti configurabile: ordine manuale, ultimo aperto, priorità dei task o alfabetico, con contatore dei task in attesa in quattro stili e anteprima ad avvio immediato al passaggio del mouse.
- Cambio rapido dei ruoli nella chat (`Ctrl+P` e `Alt+R`) fra `default`, `plan`, `smol`, `slow`, `vision`, `task`, `commit` e `advisor`, con modello e livello di ragionamento associati.
- Percorsi di file cliccabili in tutta la chat: dai chip dei tool, dai link markdown o dai blocchi di codice il file si apre direttamente nell'editor.
- Le sequenze di esecuzione dell'agente sono raccolte in un unico blocco espandibile con cronometro, così la risposta finale resta in primo piano.
- Tutti i comandi `/` e le skill funzionano anche nella chat grafica, comprese le operazioni sulle sessioni (`/login`, `/logout`, `/copy`, `/fork`, `/tree`, `/sessions`, `/drop`).
- La chat mostra lo stato di avvio dell'agente e accoda i prompt scritti durante l'inizializzazione, inoltrandoli appena è pronto.
- Il contesto dell'editor allegato ai messaggi diventa un chip cliccabile con anteprima richiudibile, al posto del testo grezzo nel fumetto.
- Primo avvio guidato: Studio rileva ciò che manca, scarica e installa `omp`, configura Git Bash, installa il font monospazio e ospita la configurazione di credenziali e modelli in una scheda protetta.
- Chip «⚠ Setup» nella barra superiore quando la configurazione è incompleta, per riaprire la procedura guidata in qualsiasi momento.
- Notifiche di sistema su Windows 10/11 e macOS quando l'agente chiede attenzione o completa un task con l'app in secondo piano, con clic diretto sul progetto interessato.
- Segnale visivo sull'icona dell'app: pallino rosso lampeggiante sulla barra delle applicazioni di Windows e badge numerato con rimbalzo nel Dock di macOS.
- Nuova sezione «Notifiche» nelle impostazioni: attivazione, testo sintetico o completo, allerta sull'icona, segnale sonoro e invio di una notifica di prova.
- Centro impostazioni unificato (`Ctrl+Alt+,`) con sei sezioni: Generale, Notifiche, Barra progetti, Workspace, Task & Agenti e Modelli.
- Editor e terminale personalizzabili — carattere, dimensione, minimappa, ritorno a capo, tabulazione, numeri di riga, scrollback, campanello e cursore — applicati subito, senza riavviare.
- Valori predefiniti dei nuovi task impostabili globalmente e sovrascrivibili per singolo progetto.
- Pannello consumi in finestra dedicata, con quote più critiche, conto alla rovescia al ripristino, andamento nelle 24 ore e velocità stimata.
- Anteprima dedicata per i file SVG aperti nell'editor.
- Schermate iniziali utili in workspace e pannello agenti, con azioni consigliate e griglia delle scorciatoie da tastiera.
- Avvisi di sistema uniformi che spiegano la causa dell'errore e offrono un pulsante per riprovare, al posto di pannelli vuoti o bloccati su «Caricamento».
- Nuova icona dell'applicazione per Windows e macOS.

### Changed

- Avvio più rapido e streaming più fluido: bundle suddiviso fra editor, terminale e diagrammi, aggiornamenti sincronizzati al refresh dello schermo e binario compilato con ottimizzazioni complete.
- Editor dei task e chat riorganizzati: prompt al centro, opzioni avanzate in un pannello richiudibile con riassunto, pulsanti di azione uniformi.
- Trascritto della chat più leggibile: indentazione e luminanza al posto dei bordi colorati decorativi, nessun limite di altezza sui blocchi di codice, prosa limitata a 65 caratteri per riga.
- Comparsa, espansione e chiusura dei blocchi avvengono con animazioni fluide, disattivate quando il sistema richiede movimento ridotto.
- La chat esegue direttamente i comandi standard (bash, write, edit, eval) senza chiedere approvazione, allineandosi al terminale.

### Fixed

- Accessibilità: etichette su tutti i controlli, `Tab` che resta dentro modali e cassetti, chiusura con `Esc`, contrasti conformi e annunci dei cambi di stato dell'agente.
- Alla chiusura di una scheda o dell'applicazione vengono terminati anche tutti i processi figli: niente più processi orfani in background.
- Il tasto di stop interrompe l'agente all'istante (`Esc`, `Alt+C`, `Ctrl+C`).
- Lo storico unisce le sessioni su disco e la cronologia, così anche le sessioni nate da un task si riprendono correttamente.
- Nessun disallineamento dei messaggi quando ci si aggancia a una sessione già in corso.
- Il pannello consumi non segnala più progetti attivi che non lo sono e ripulisce le tracce rimaste indietro.
- La chat resta ancorata in fondo durante lo streaming e si riaggancia da sola quando ti riavvicini al fondo.
- L'editor conserva posizione di scorrimento e cursore di ogni file al cambio di scheda o di progetto.
- Corretti il doppio anello di focus sul prompt, l'altezza della casella di testo dopo l'invio, la barra di aiuto della palette dei comandi, le immagini incollate due volte e gli avvisi spuri all'avvio.
- Il controllo aggiornamenti di `omp` legge la versione corretta anche quando l'output contiene sequenze di colore, e gestisce gli errori di rete.
- Canale Nightly: l'aggiornamento propone sempre l'installer della build annunciata, e quelli delle build precedenti vengono rimossi alla pubblicazione.

### Security

- Le anteprime SVG e i prototipi HTML vengono aperti in un contenitore isolato, privo di script e di accesso all'applicazione, con il contenuto ripulito prima del rendering.
- L'aggiornamento di Studio rifiuta qualsiasi pacchetto privo di impronta SHA-256 verificata, ricontrolla il file su disco subito prima di eseguirlo e cancella sempre i file temporanei.
- L'installazione di `omp` si interrompe se l'impronta pubblicata su GitHub non corrisponde al file scaricato.
- I database di `omp` vengono aperti in sola lettura, senza possibilità di modificarli o bloccarli, e le interrogazioni non bloccano l'interfaccia.
- Ogni percorso richiesto viene risolto e verificato dentro la radice del progetto, bloccando le uscite tramite `..` o collegamenti simbolici.
- Dall'interfaccia sono raggiungibili solo i comandi dichiarati nei permessi dell'applicazione; su Windows Studio registra la propria identità per le notifiche di sistema.
## [1.1.0] - 2026-08-24

### Added

- La chat GUI mostra uno stato iniziale utile e una palette slash completa di
  firma, alias, descrizione e sottocomandi.
- I pannelli FILE, GIT, quote e anteprima mostrano gli errori reali e consentono
  di riprovare, invece di restare vuoti o su «Caricamento».
- Gli aggiornamenti possono seguire il canale stabile oppure Nightly, che riceve
  automaticamente le build più recenti senza esporle agli utenti stabili.

### Changed

- Le risposte, il ragionamento e i risultati degli strumenti si aggiornano
  progressivamente in Markdown mantenendo la vista agganciata in fondo.
- Le card degli strumenti mostrano già durante l'esecuzione percorsi, opzioni,
  task e dati strutturati; gli errori hanno uno stato visivo distinto.
- Dialoghi, menu e scorciatoie rispettano il fuoco attivo, si chiudono con
  `Esc` e usano i livelli e i colori semantici dell'interfaccia.

### Fixed

- La superficie GUI non si congela più appena omp pubblica l'identificativo
  della sessione: invio, transcript e menu restano reattivi.
- I messaggi dell'assistente, i delta di streaming e i risultati dei tool
  compaiono nel transcript invece di restare invisibili o perennemente attivi.
- I comandi slash vengono eseguiti una volta sola con `Invio`; quelli non
  disponibili nella GUI indirizzano esplicitamente alla scheda TERMINAL.
- `Invio` nel composer non approva più accidentalmente una chiamata a uno
  strumento mentre è visibile una richiesta di conferma.
- Il passaggio tra GUI e TERMINAL conserva la stessa sessione in entrambi i
  versi e la chiusura di un progetto termina il relativo processo omp.
- Le sessioni lunghe non perdono richieste RPC valide per risposte senza
  identificativo e i comandi shell dispongono del timeout esteso.
## [1.0.1] - 2026-08-24

### Fixed

- La scheda GUI resta utilizzabile quando la sessione da riprendere non esiste
  più: apre automaticamente una nuova chat invece di lasciare `omp` terminato.
## [1.0.0] - 2026-08-24

### Added

- Seconda superficie nativa per l'agente: la colonna destra diventa a schede
  `TERMINAL | GUI`, con handoff esplicito e conservazione della stessa sessione
  tramite `--resume`.
- Client nativo Svelte 5 che pilota `omp --mode rpc-ui` su stdio NDJSON con
  trasporto Rust a coalescenza di delta e riassemblaggio di chunk protocollo v2.
- Transcript nativo con rendering markdown, blocchi di ragionamento collassabili,
  30 card dedicate per i tool di sistema, gestione subagent e visualizzazione todo.
- Gate di approvazione strutturato con policy configurabile (`ask-writes`,
  `ask-all`, `yolo`) nel pannello impostazioni, salvata in locale senza toccare `~/.omp`.
- Intercettazione intelligente dei comandi slash e gestione della coda di prompt
  con interruttore steer/follow-up.
## [0.9.0] - 2026-08-24

### Added

- Ogni progetto dispone di una coda ordinabile di prompt: un task avvia una
  sessione pulita, passa automaticamente allo storico e mantiene il badge `TASK`.
- Le sessioni storiche si riprendono con un click nello stesso terminale, senza
  riavviare il processo `omp`.

### Fixed

- Gli aggiornamenti di Studio non propongono più installer destinati a un altro
  sistema operativo quando nella release manca il pacchetto compatibile.
- Ogni nuova release viene pubblicata solo dopo aver generato sia l'installer
  Windows x64 sia il DMG universale per Mac Intel e Apple Silicon.
## [0.8.1] - 2026-08-21

### Changed

- Il terminale su macOS tratta Option come Meta: le scorciatoie Alt di `omp`
  (es. Option+P per il selettore modelli) funzionano invece di inserire i
  caratteri speciali della mappatura italiana.

### Fixed

- Il terminale su macOS mostra di nuovo le icone Nerd Font: Studio include ora
  il proprio font monospazio con glifi Nerd e non dipende più dal font matching
  di sistema di WebKit, che su macOS 27 disegna i glifi privati come quadretti.
## [0.8.0] - 2026-08-21

### Added

- Nuovo tool `studio_preview` per l'agente: permette a `omp` di creare prototipi di
  componenti UI (React, Tailwind CSS, Lucide) e aprirli istantaneamente nella
  sandbox interattiva al centro dell'app durante il vibecoding.
- Salvataggio automatico dei prototipi generati nella cartella `proto/` del progetto,
  con aggiunta automatica a `.gitignore` per evitare di sporcare il working tree.
- Supporto per rendering e compilazione a caldo di componenti TSX/JSX, visualizzatore
  del codice sorgente con pulsante di copia rapida e switch del viewport (Desktop, Tablet, Mobile).
## [0.7.1] - 2026-08-21

### Fixed

- Il tool `studio_diagram` per la whiteboard dei diagrammi è ora caricato
  automaticamente in ogni sessione `omp` avviata da Studio: non serve più
  passare l'estensione a mano con `-e`.
## [0.7.0] - 2026-08-21

### Added

- Nuovo pannello GIT nella colonna sinistra: mostra il branch corrente, i file con
  modifiche non committate (con righe aggiunte/rimosse), l'ultimo commit dell'agente
  e lo storico recente. Un click su un file apre il confronto affiancato nell'editor,
  anche per le modifiche già committate — non serve più cercare a mano cosa ha
  toccato l'agente quando il suo lavoro finisce con un commit.
- Cambio branch e creazione di un nuovo branch direttamente dal pannello GIT,
  con blocco automatico quando ci sono modifiche non committate.
- Le sessioni recenti dell'agente compaiono nella timeline del pannello GIT:
  un click le riprende nel terminale del progetto con `--resume`.
- Whiteboard dei diagrammi: l'agente può usare il tool `studio_diagram` per
  disegnare un diagramma Mermaid che compare renderizzato e ingrandibile
  nella colonna centrale, al posto dell'ASCII art nel terminale.
- Anteprima live in sandbox per i file HTML: il pulsante "Anteprima"
  nell'editor apre il prototipo interattivo (desktop/tablet/mobile) senza
  uscire dall'app, isolato dal resto del sistema.
## [0.6.5] - 2026-08-20

### Changed

- Riprogettata la logica di raccomandazione dei modelli per i ruoli operativi: priorità assoluta ai modelli Tier 1/Top ELO dagli account in abbonamento (OAuth flat) per i ruoli principali e riserve cross-provider con safety-net gratuita (Zero-Cost).
- Integrazione delle metriche di velocità reali (token/sec misurati da `agent.db`) per la selezione ottimale dei ruoli veloci (`smol`, `commit`).
- Protezione totale dai costi imprevisti: esclusione automatica di modelli a consumo pay-per-token non inclusi negli abbonamenti dell'utente.
- Arricchiti i chip di suggerimento e i tooltip con badge informativi su Coding ELO stimato, velocità effettiva misurata (tok/s), provider in abbonamento e riserva a costo zero.
- Introdotto un motore di fallback deterministico basato sulla matrice ELO che garantisce raccomandazioni istantanee e resilienti anche in caso di latenza o disservizio temporaneo del motore AI.
## [0.6.4] - 2026-08-20

### Added

- Raccomandazione intelligente dei modelli per i ruoli operativi OMP basata su analisi AI one-shot in background: selezione contestuale dei migliori modelli primari e riserve di fallback cross-provider per garantire resilienza a rate-limit (429) e disservizi.
- Cache reattiva per le raccomandazioni AI con pre-filtraggio anti-obsolescenza e pulsante per forzare la rianalisi su richiesta.
## [0.6.3] - 2026-08-20

### Changed

- Riprogettata la gestione dei ruoli operativi OMP nel modale modelli con layout Master-Detail a due colonne e cassetto laterale dedicato al Ciclo Rapido (Ctrl+P).
- Introdotti suggerimenti intelligenti a 1-click basati sul catalogo reale per i modelli primari e le riserve di ciascun ruolo.
- Sostituito il menu a tendina del reasoning con il nuovo componente ReasoningSlider interattivo a gradini, con snapping, supporto da tastiera e indicazione visiva del budget token.
- Gestione riordinabile e potenziata delle catene di fallback con badge di provider, metriche di contesto/funzionalità e avvisi di ridondanza.
## [0.6.2] - 2026-08-20

### Changed

- Passaggio dall'installer Windows standard .msi al setup NSIS (.exe) leggero con modalità per-utente (`currentUser`), eliminando le richieste di permessi amministratore (UAC) e velocizzando l'installazione iniziale.
- Aggiornamento in-app completamente silenzioso: l'applicazione esegue il setup in background con riavvio automatico senza aprire procedure guidate esterne.
- Riprogettazione completa dell'interfaccia di gestione modelli e ruoli: rimossi tutti gli emoji decorativi e colori semantici non conformi in favore di badge tipografici monocolore, token di sistema e icone SVG pulite.
- Unificato il modello di persistenza nella gestione modelli: aggiunta la gestione a bozza per i provider personalizzati e protezione contro la perdita accidentale di modifiche non salvate alla chiusura del modale.
- Accessibilità e navigazione da tastiera nel selettore modelli e nei modali di sistema: aggiunta semantica WAI-ARIA (`role="dialog"`, `role="tablist"`, `role="listbox"`), supporto ai tasti freccia nel menu a discesa dei modelli e chiusura con `Esc`.
- Estesa l'assegnazione rapida dei fallback nel catalogo a tutti gli 8 ruoli operativi di OMP.
## [0.6.1] - 2026-08-19

### Added

- Aggiunto il pulsante "Ricontrolla" nell'intestazione e nel piè di pagina del modale di aggiornamento di OMP Studio, per consentire di verificare in qualsiasi momento la presenza di versioni ancora più recenti su GitHub bypassando la cache HTTP.
## [0.6.0] - 2026-08-19

### Added

- Gestione completa di provider, modelli e ruoli OMP integrata nella GUI: modale dedicato accessibile dalla barra superiore o con scorciatoia `Ctrl+Alt+M` (`Ctrl+Alt+,`).
- Assegnazione visiva dei modelli ai ruoli operativi OMP (`default`, `plan`, `smol`, `slow`, `vision`, `task`, `commit`, `advisor`), livello di reasoning/thinking e ordinamento della sequenza di ciclo rapido (`Ctrl+P`).
- Gestione semplificata delle catene di fallback per ciascun ruolo con aggiunta rapida, eliminazione e riordinamento della priorità dei modelli di riserva.
- Rilevamento automatico e intelligente di nuove versioni dei modelli: pulsante dedicato per verificare la disponibilità di aggiornamenti (es. `opus-5` → `opus-5.1`, `gemini-3.6` → `gemini-3.7`) con finestra di riepilogo comparativa e applicazione in blocco a tutti i ruoli confermati.
- Esploratore del catalogo modelli OMP con ricerca full-text, filtri per provider e capacità (Vision, Reasoning), specifiche tecniche e azione rapida di assegnazione ai ruoli.
- Gestione dei provider supportati (attivazione/disattivazione e stato credenziali autenticate) e configurazione visiva di provider ed endpoint custom (OpenAI-compatibili, Ollama locali, proxy) in `models.json`.
- Pulsante per il riavvio immediato delle sessioni OMP nei terminali dei progetti aperti per applicare all'istante le modifiche alla configurazione dei modelli.
- Rilevamento dei provider e modelli utilizzati dai subagenti e dai fallback di `omp` nel popover dei consumi, mostrando il progetto in uso sotto ciascun fornitore attivo.
## [0.5.1] - 2026-08-19

### Added

- Evidenziazione della sintassi per i file SQL e formati di configurazione/script (.sql, .xml, .config, .csproj, .vbproj, .props, .targets, .resx, .py, .yaml, .toml, .ini, .sh, .ps1, .bat) nell'editor Monaco.
- Riconoscimento automatico e clic diretto sui percorsi di file e nomi menzionati nel terminale (es. "agents.md", percorsi relativi/assoluti, diff Git, tag snapshot `[file#tag:riga]` e numeri di riga `:riga:col`) per aprirli direttamente nell'editor.

### Fixed

- Apertura corretta dei link web cliccati nel terminale nel browser di sistema predefinito tramite il plugin opener.
## [0.5.0] - 2026-08-19

### Added

- Mostra il conto alla rovescia al reset per ciascun limite nel popover dei consumi (es. "· tra 1h 25m"), con data e ora esatta nel tooltip.

### Changed

- Nel popover dei consumi l'indicazione dei progetti in uso è mostrata una sola volta sotto l'intestazione del provider anziché sotto ogni singola barra di limite.

### Fixed

- Nella barra superiore il pallino di stato delle tessere di progetto (completato o attenzione richiesta) non viene più tagliato dal bordo arrotondato.
- Nel popover dei consumi l'animazione di aggiornamento ruota esclusivamente l'icona interna senza ruotare l'intero pulsante.
## [0.4.0] - 2026-08-17

### Added

- Controllo e installazione degli aggiornamenti di OMP Studio direttamente in app dalla barra inferiore, con verifica da GitHub Releases, download tracciato in percentuale e velocità, visualizzazione note di rilascio e riavvio per l'installazione.

### Changed

- Nell'editor le righe lunghe non vanno più a capo: scorrono in orizzontale mantenendo visibili i numeri di riga.
- Nel pannello consumi l'indicazione dei progetti che usano un provider mostra solo i nomi dei progetti.

## [0.3.1] - 2026-08-13

### Added

- Supporto completo cross-platform per macOS (Apple Silicon e Intel): shell PTY nativa ($SHELL zsh/bash), risoluzione automatica del binario `omp`, scorciatoie da tastiera con `Cmd` (⌘) e gestione percorsi POSIX.
- Iniezione automatica dei percorsi binari utente (`~/.bun/bin`, `~/.cargo/bin`, `/opt/homebrew/bin`, ecc.) nella variabile `$PATH` per le sessioni PTY su macOS.

### Fixed

- Corretto errore di compilazione `libsqlite3-sys` con versioni recenti del compilatore Rust.
- Risolto limite di memoria V8 durante la build frontend di Monaco Editor.
## [0.3.0] - 2026-08-03

### Added

- Apri più file nello stesso progetto come schede dell'editor, con diff e chiusura su ogni scheda; `Ctrl+W` e `Ctrl+F4` chiudono il file attivo.
- Rinomina un progetto e imposta una sigla personale di più caratteri dal suo riquadro.

### Changed

- Il selettore temi separa chiari e scuri in due tab, riapre sull'ultima tab usata e mostra il nome del tema applicato accanto al colore.
- I colori automatici dei progetti seguono ora la palette e la luminanza del tema attivo; le scelte manuali restano invariate.
- Il percorso nel riquadro di un progetto viene ellissato senza uscire dal bordo.
## [0.2.1] - 2026-08-03

### Added

- Aggiunge i 48 temi chiari builtin di `omp` e li separa dai 52 temi scuri nello
  switcher; la scelta aggiorna insieme guscio, editor, terminale e sessioni `omp`.

### Changed

- All'avvio riconosce anche `theme.light` quando `theme.dark` non è impostato.

## [0.2.0] - 2026-08-03

### Added

- Il pannello consumi si apre e si chiude con `Ctrl+Alt+U`, senza staccare le mani
  dalla tastiera. La scorciatoia è indicata anche nel suggerimento del pulsante.
- Sotto ogni barra del pannello consumi c'è ora scritto chi sta usando quella quota
  in questo momento — per esempio "In uso da: OMP Studio · AreaIT, Windows Terminal ·
  GestioneFlotta" — così si sa subito se il conto lo sta facendo salire un'altra
  finestra. Se nessuno la sta usando non compare niente.
- Selettore di tema nella barra superiore: 52 temi scuri di `omp`, con filtro.
  Cambia insieme i colori di Studio e quelli della TUI, che d'ora in poi partono
  dallo stesso tema. All'avvio Studio adotta da solo il tema già scelto in `omp`.
- `Ctrl+click` su un percorso di file stampato dall'agente lo apre nell'editor, alla
  riga indicata. I percorsi fuori dalla cartella del progetto vengono ignorati.

### Changed

- Interfaccia più silenziosa: gli stati dell'agente non usano più aloni luminosi
  colorati né verde e blu. Restano un anello e un punto in due soli colori —
  cremisi quando lavora o ha finito, ambra quando aspetta una risposta.
- La barra superiore non si ingrandisce più al passaggio del mouse: schede, logo e
  spaziature restano fermi. È ora alta 48px, con schede e logo proporzionati.
- Un solo progetto colorato per volta: la scheda attiva è piena nel colore del
  progetto, le altre sono neutre con la sola iniziale tinta. Prima ogni progetto
  aperto era un blocco saturo.
- Una sola animazione continua in tutta l'app, al posto di sette: il respiro della
  scheda "al lavoro", ridisegnato per non tenere occupata la scheda video a riposo.
- Nel riquadro della scheda il percorso viene troncato al centro invece di scorrere
  avanti e indietro: la coda del percorso è la parte che serve.
- Colori e raggi dell'interfaccia derivano ora da poche costanti, quindi stati come
  "riga sotto il mouse" o "riga selezionata" si comportano allo stesso modo in ogni
  pannello, anche sopra il terminale e dentro i popover.
- Le colonne si separano per differenza di sfondo invece che per linee: spariti i
  divisori verticali e i bordi sotto le intestazioni. Le righe dell'albero
  svaniscono passando sotto l'intestazione, e il divisore trascinabile compare in
  cremisi solo quando ci passi sopra.

### Removed

- Sfocatura di sfondo dietro le finestre di dialogo: costava un ridisegno continuo
  del terminale sottostante senza aggiungere informazione.
## [0.1.0] - 2026-07-30

### Added

- Prima versione pubblica: guscio desktop multi-progetto per l'agente `omp`, con
  terminale integrato, albero dei file, editor e pannello consumi in una sola finestra.
- Barra dei progetti in alto: ogni progetto è una scheda con il proprio terminale
  sempre vivo, ordinamento automatico per ultimo uso e colore personalizzabile
  (palette di otto tonalità o selettore libero).
- Stato dell'agente leggibile a colpo d'occhio sulla scheda e nella barra inferiore:
  inattivo, al lavoro, in attesa di una risposta, lavoro concluso.
- Selettore di progetti dal pulsante `+` o con `Ctrl+Alt+N`: elenca le cartelle nella
  radice dei repository segnalando quelle già aperte, e permette di sfogliarne altre.
- Albero dei file con icone per tipo, indicatori di stato Git (modificato, aggiunto,
  non tracciato, rimosso, rinominato) e aggiornamento automatico quando l'agente
  tocca un file.
- Editor Monaco con confronto affiancato rispetto alla versione in Git, marcatori nel
  margine per le righe cambiate, indicatore di modifiche non salvate e salvataggio
  con `Ctrl+S`. Ogni progetto ricorda il file che aveva aperto.
- Anteprima dal vivo per Markdown e SVG accanto all'editor, con divisorio trascinabile,
  e visualizzatore dedicato per le immagini con zoom, spostamento e ripristino 1:1.
- Elenco e ricerca full-text delle sessioni dell'agente, per riprendere un lavoro
  interrotto senza cercarlo a mano.
- Pannello consumi con quota residua per fornitore, aggiornamento manuale, indicazione
  dell'ultimo aggiornamento e animazioni di riempimento delle barre.
- Controllo e installazione degli aggiornamenti di `omp` dalla barra inferiore, con
  conferma, log e proposta di riavvio.
- Controlli finestra nativi integrati nella barra superiore e ripristino di posizione
  e dimensione all'avvio.
