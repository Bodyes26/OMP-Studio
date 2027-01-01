# Decisioni

_Scelte fatte e perche': data, scelta, motivo, alternative scartate, fonte._

Studio Remote — priorità d’uso chiarita dall’utente il 2026-11-01: «principalmente l’interfaccia dove controllo e termino il lavoro quando sono lontano dal computer o quando devo far partire un lavoro urgente e non sono al computer». Il progetto mobile deve quindi partire da controllo e completamento dei lavori remoti e avvio urgente; non dalla riproduzione dell’IDE desktop. Questa è una priorità d’uso approvata, non ancora l’approvazione di una navigazione o di una proposta grafica. [sessione 01a1973a]

Studio Remote mobile — 2026-11-01, scelta dell’utente: struttura B «Elenco espandibile» («confermiamo B»). I rami si espandono nell’elenco dei progetti; la chat si apre a tutto schermo e si chiude con ×; l’anteprima si apre dalla chat e si torna con ‹. Nessuna barra di sezioni e nessuna vista Attività dedicata («non gli dedico più spazio»): i passaggi restano compressi nella chat. Scartate A e C. Nuovi requisiti per la prossima iterazione: Nuovo lavoro con selezione rapida del progetto, conversazione al posto di «Dove» con ingombro minimo, possibilità di salvare in coda senza avviare, scelta di ruolo/modello; quote di utilizzo visibili a livello di macchina e per provider sui progetti al lavoro. Nota tecnica: il protocollo attuale `create_task` usa le impostazioni predefinite del progetto, quindi un lavoro in coda con ruolo/modello scelto da Remote richiede un’estensione. [sessione 01a1973a]

Studio Remote mobile — 2026-11-01, scelte utente sulla B: «Nuovo lavoro» nella forma «prima il testo» e quote nella forma «striscia». Su richiesta dell’utente («non ha molto senso che per continuare una chat mi chiede su quale ramo continuare ma su nuova chat non mi chiede su quale ramo»; la scelta era richiesta anche per la coda) la scelta Continua/Nuova chat/Nuovo ramo è tolta. Nuovo lavoro segue le regole della coda di Studio (src/lib/lanes/queueDispatch.ts): Avvia ora parte in Principale se libera, altrimenti in un ramo creato apposta; un interruttore «Ramo nuovo» forza il ramo isolato; Metti in coda non chiede destinazione, la decide Studio all’avvio. Continuare una chat esistente si fa scrivendo nella chat del progetto. Quote: la striscia mostra solo i provider in uso; toccandola si vedono tutti i provider configurati, come nel popover quote di Studio. Da verificare in implementazione: se il task in coda può conservare «Ramo nuovo» e ruolo/modello (oggi create_task usa le impostazioni predefinite del progetto). [sessione 01a1973a]

Studio Remote mobile — 2026-11-01, gestione della coda dei lavori (scelte dell’utente): selettore ruolo/modello con i componenti del composer di Remote confermato («molto meglio, confermiamo questo»). Coda dentro il progetto, sotto i rami; un progetto a ramo unico si espande se ha lavori in coda. Modifica nello stesso pannello di Nuovo lavoro (Salva/Avvia ora; menu con Programmazione, Sposta su/giù, Elimina con conferma). Impostazioni gestite da Remote: testo, immagini, direttive, ruolo, modello, ragionamento, programmazione; esclusi prewalk, solo avvio manuale e contesto editor. Le conferme di Studio prima dell’avvio (soglia agenti attivi, file locali da copiare nel worktree) si rispondono dal telefono. Vincoli per l’implementazione emersi dall’analisi del codice: RemoteTask proietta solo testo (troncato a 4.000 caratteri), stato, posizione, programmazione, ripresa e prossimo; update_task modifica solo testo e programmazione; run_task non può forzare il worktree né rispondere alle conferme (oggi restituisce «Conferma richiesta sulla macchina»). Servono estensioni di protocollo e host: campi immagini/direttive/ruolo/modello/ragionamento, testo completo, destinazione nuovo worktree, risposta alle conferme. [sessione 01a1973a]

- File esterni (2026-11-08): niente finestra separata e niente tab nel progetto attivo. I file esterni hanno uno spazio fisso «File esterni» nella barra progetti, perché riusa editor, anteprime e corsie. La lettura e la scrittura fuori dai progetti passano da percorsi autorizzati da un'azione dell'utente, senza allentare il confine di `resolve_path`. Aprire un file vale come consenso perché l'agente lavori nella sua cartella (radice git se esiste). Registro: docs/requisiti/file-esterni.md. [sessione 01a1babd]

2026-11-16 — Multi-istanza: scelto iroh con relay ospitato dall'utente, cifratura da capo a capo e certificati del sistema per raggiungere il relay dalle reti aziendali. Nessun servizio di n0; Studio Remote mantiene il relay Bun per il telefono. Approvazione: «direi ok per tutto» dopo la prova riuscita PC in ufficio–Mac a casa (531 ms, ping mediano 87,5 ms, 52 Mbit/s); gli altri scenari sono assunti, non verificati. Riferimenti: Gate R49, R-MI-16/17, MI00. MI01 centralizza l'IPC locale; il controllo completo di progetti remoti resta da implementare. [sessione 01a1e051]

## Multi-istanza: sicurezza e compatibilità

- Confinamento dei percorsi (A5, 2026-11-20): vale per le macchine abbinate senza Agenti né Terminale, su ogni comando (letture e File e Git). Agenti e Terminale equivalgono già a una shell (R-MI-09: gli ambiti non sono una sandbox), quindi confinarli non protegge nulla e romperebbe letture legittime fuori dai progetti (Laboratorio, progetti chiusi). Prima il confinamento scattava solo con tutti gli ambiti spenti e una macchina con il solo File e Git poteva scrivere ovunque.
- Azioni host (M11): `read_queue`/`write_queue` restano nelle radici dichiarate dell'host e i `projectId` devono essere progetti noti; `open_project` non si confina, perché richiede Agenti e i progetti chiusi possono stare fuori dalla radice (R-MI-04).
- «Agente al lavoro» per l'aggiornamento delle copie (R-MI-27) si legge dal turno della sessione RPC (`agent_start` → fine terminale), non dal lock interattivo delle automazioni: quello resta preso per tutta la vita della sessione e bloccherebbe l'aggiornamento per sempre.
- Versioni (R-MI-10): compatibili se coincide la base stabile major.minor.patch (le nightly differiscono solo per `-nightly.N`). A versione diversa l'host manda uno snapshot ridotto (`reduced: true`, solo progetti) e la finestra ne ricostruisce le tessere.
- Battito: Ping ogni 10 s con 10 s di attesa, tre fallimenti di fila chiudono la connessione: abbastanza tollerante da non staccare un trasferimento grande su relay lento.
- Stream (B1): se l'host scarta frame invia `Resync` e il consumatore si riaggancia da capo, invece di proseguire con un buco. [sessione corrente]

## Multi-istanza — prima Nightly senza worker remoto

Per il primo giro si pubblica dal Mac con `npm run nightly -- --no-remote`: GitHub Actions costruisce Windows e Linux. La doppia build Mac+PC si prova dalle Nightly successive, dopo aver installato su entrambe una versione che conosce il nuovo flusso. L’utente ha chiesto di non avviare test o prove locali durante la scrittura del codice; il registro non segna l’accettazione come eseguita. [sessione 01a1fd2b]

2026-11-24 (F32): un progetto su più macchine deve comportarsi come locale. Studio avanza da solo anche verso origin (solo fast-forward), unisce da solo le copie divergenti quando git non trova conflitti (commit di unione deterministico, costruibile da qualunque macchina), tratta il diario con merge=union negli attributi locali e lo committa a fine turno, sposta da solo le modifiche non committate al cambio di macchina e aggiorna da sole le macchine più vecchie quando sono libere. Il push su GitHub resta sempre una scelta dell'utente. Motivo: ogni passo manuale rimasto (pull, conferme, attese) era un attrito segnalato; le sicurezze restano (cartella libera, nessun rebase/reset, nessuna unione con conflitti scritta nei file). Fonte: docs/requisiti/multi-istanza.md R-MI-57…66. [sessione 2026-11-]

## Stati transitori che non scadono

Un avviso transitorio deve avere chi lo ritira su ogni uscita, non solo nel caso felice. Tre forme ricorrenti di blocco, corrette il 2026-11-26: (1) un badge impostato in testa a un flusso asincrono senza un ramo che lo pulisca — si pulisce subito dopo l'esito dell'operazione e, se l'operazione e' «riavvia», anche con una rete di sicurezza a 10 s, perche' il riavvio puo' essere bloccato da un altro percorso; (2) un ciclo che segue lo stato remoto senza tetto — ogni follow ha un limite (30 min per Studio, 2 h per omp) oltre il quale la riga non viene piu' presentata come «in corso»; (3) uno stato 'failed' che nessuno sostituisce — si toglie da solo quando la versione letta della macchina ha raggiunto quella chiesta (regola pura updateFailureObsolete, R-MI-38/R-MI-68). Le conferme di machineFeedback restano con TTL per tipo (IMP-006); gli avvisi R-MI-51 restano 6 s, sticky se la macchina sta lavorando. [sessione Transien]

- 2026-11-28 — Estensioni condivise (D7/S10-03): gli helper di binding (`normalizePathForBinding`, `isLabBriefApprovedOnDisk`) hanno una sola definizione in `studio-plan.ts`, importati da `studio-lab.ts` con specificatore relativo letterale. Verificato sul binario omp 19.2.1 con estensioni di prova fuori dal repo: il loader risolve `./file.ts` relativo, ma valuta ogni file `-e` come modulo separato (lo stato di modulo non e' condiviso; quello condiviso passa gia' da `globalThis` in `STATE_SYMBOL`). Percio' vale il vincolo «import relativo letterale», non l'identita' dell'oggetto funzione dentro omp. Studio scrive `studio-plan.ts` accanto a `studio-lab.ts` sia in `rpc_open_lab` sia nel PTY.
- 2026-11-28 — Test che leggono il sorgente (D5): restano solo dove il bersaglio e' proprio «questo testo non c'e'» (nessun `<Tooltip>` attorno a un comando). Il cablaggio delle estensioni e' un unico contratto in `test/extension-wiring.test.ts` che verifica `include_str!` e la variabile di `write_extension` che arriva a `-e`, senza fissare la forma delle righe. [sessione ExtRelay]

2026-11-28 — Attrito git fra le macchine dello stesso utente (F34, R-MI-71…74): Studio non lascia mai un repository in conflitto, unisce per righe CHANGELOG*.md e docs/progetto/*.md in tutti i progetti, committa a fine turno i soli file cambiati dall'agente nei progetti presenti su più macchine (messaggio fisso «Studio · macchina · chat») e offre «Allinea tutto» con un agente. Scartato di nuovo lo specchio continuo delle modifiche non committate: con commit di fine turno e unione automatica non serve, ed è la parte più rischiosa. Errori attesi del trasporto solo nel log (D1), Stop durante l'insediamento scarta il task (D2), uscita forzata dopo 10 s con WebView bloccata (D3). [sessione 01a221c1]

## Niente panic=abort nel profilo release (2026-12-03)

Il profilo release torna a panic=unwind. Con abort, `objc2::exception::catch` usato da wry attorno alle risposte dei protocolli personalizzati non cattura nulla: una risposta a una richiesta già annullata da WebKit chiudeva Studio su macOS. Costo: binario un po' più grande; in cambio un panic in un task non chiude più l'intera app. [sessione 01a2376b]

## Tempi morti fra macchine: D-TM1…D-TM4 (2026-12-03)

Approvate dall'utente il 2026-12-03 (piano in docs/PLAN.md). D-TM1: una lettura instradata si arrende a 15 s con «‹macchina› non risponde»; le azioni lunghe tengono 60/300 s ma dopo 5 s dicono «ancora in corso». D-TM2: il velo intero resta per il passaggio fra copie dello stesso progetto; aprire un progetto diverso sull'altra macchina mostra solo lo stato nella colonna chat. D-TM3: le attese si vedono nel chip «Macchine» dopo 400 ms. D-TM4: l'ultimo dato noto resta in memoria per la sessione di Studio, attenuato con «in lettura», mai su disco. La sonda del peer morto non chiude una connessione da cui arrivano byte: su un relay occupato da un trasferimento il Pong può tardare. [sessione 01a2376b]

## Studio Wrapped: titoli di testa e dati locali

L’utente ha scelto «Titoli di testa», nello stile Overdrive, e la cartolina PNG di soli aggregati (WRP-001…004). Il racconto è un’eccezione aperta su richiesta, non un’interruzione dell’officina. Rilegge le statistiche locali già raccolte da omp, senza telemetria, e la cartolina omette percorsi, prompt e nomi di progetti o modelli. Navigazione manuale e movimento ridotto conservano gli stessi capitoli. [sessione 01a23bc5]

## Quarta review 1.11.0 (D-F1…D-F4)

Abbinamento in rete locale confermato su entrambi gli schermi; commit di fine turno occupato ritentato dal frontend conservando la base; anteprime del Laboratorio dall'altra macchina solo con il permesso File e limite di 16 MiB (scelta dell'utente invece di «solo locali»); lo stage sopravvive agli spostamenti e un file tolto con rm --cached ferma l'operazione. Dettaglio e motivi in docs/DECISIONS.md. [sessione 01a23c36]

## Accesso agenti: Principale come destinazione predefinita e ambito «tutti i progetti» (2026-12-08)

- Gli avvii senza finestra (accesso agenti, telefono) e l'auto-avvio vanno nella Principale quando non ha un turno o una consegna in corso; una sessione viva ma ferma non è un agente al lavoro. Worktree nuovo solo se un altro agente ci lavora. Perché: richiesta di Maurizio («Regola generale per TUTTI i progetti Studio»), evitare worktree inutili.
- La scelta e la riserva della Principale avvengono nell'host, in `startTaskFlow`, senza attese fra fotografia delle corsie e riserva (`MainLaneReservations`): due avvii simultanei non possono consegnare entrambi alla Principale. Nessun controllo separato lato client.
- Principale ferma per quota: blocco con il motivo, niente worktree (un worktree finirebbe sulla stessa quota).
- «Tutti i progetti» è un ambito, `manage` è un permesso: separati. I client esistenti non si allargano da soli (campo assente = elenco); il passaggio è manuale, con conferma, stessa credenziale.
- Le cartelle si aprono solo per nome dentro la cartella dei progetti, con il confinamento del telefono; niente percorsi assoluti né GitHub. Aprire e creare non cambiano il progetto in primo piano. Chiudere avviene solo se la scheda non chiederebbe conferme. [sessione 01a2560b]

PERF-016: negli switch di progetto niente confronto di righe, nelle corsie solo differenze; testo sempre visibile. I divisori aggiornano la resa una volta per frame e salvano al rilascio, per evitare scritture sulle copie a ogni evento. Fonte: richiesta di fluidità del 12 dicembre e prove in docs/requisiti/prestazioni.md. [sessione 01a26a47]

Il π di pietra lega installazione, ingresso e cambio macchina. Nell’area di lavoro si privilegiano testo, selezione e focus; niente rumore di fondo in movimento. Fonte: richiesta utente del 12 dicembre, R-MI-81 e IWN-007. [sessione 01a26a63]

Studio Remote: separare il gesto per aprire la chat da quello per espandere rami e lavori, anche quando si attende una risposta. Conteggio ed elenco derivano dalla stessa coda unita. Durante il ricaricamento la posizione nel blocco distingue i frammenti già inclusi dalle ripetizioni intenzionali. [sessione 01a26eaf]

## Rami: pill, clic e working set

Nessun cap di agenti simultanei: rimossa la conferma dal terzo agente e la coda corsia (RAM-002). [sessione BranchBa]

## Modelli gratuiti: scoperta e provider personalizzati

La scoperta dei gratuiti e' guidata dal feed `free-models.json`: ogni provider dichiara il tipo di catalogo (pubblico o derivato da omp) e il feed decide quali id sono gratuiti. Le fonti derivate da omp (suffisso, elenco curato, host solo-gratuito) condividono il catalogo di omp; quelle pubbliche hanno un report per provider, cosi' un errore di rete conserva i modelli gia' noti invece di marcarli rimossi.\n\nOgni provider personalizzato del catalogo viene scritto in `models.yml`/`models.json` con `auth` e `discovery: {type: openai-models-list, injectV1: false}`. Motivo: omp arricchisce i modelli scoperti con il suo catalogo incluso (contesto e prezzo) e OrcaRouter, che nel suo /models non dichiara il contesto, diventa utilizzabile; inoltre i nuovi modelli compaiono senza una nuova scoperta di Studio. L'elenco esplicito dei modelli gratuiti resta la verita' per il pool: la scoperta di omp puo' elencare anche modelli a pagamento dello stesso provider, che il ruolo free non usa.\n\n`sync_custom_models` gestisce i modelli che Studio ha scoperto come gratuiti (aggiorna nome/contesto, rimuove quelli spariti o non piu' idonei) ma lascia le voci che il registro non conosce: la presenza di un provider in `models.json` non prova che Studio lo abbia collegato (l'utente puo' averlo aggiunto a mano nei Modelli) e cancellare i suoi modelli a pagamento romperebbe quella configurazione. Un contesto sconosciuto non fa uscire la voce: senza `contextWindow` omp usa il valore predefinito e la scoperta successiva lo riporta.\n\n`disconnect` rimuove solo un provider il cui host coincide con quello del template del catalogo; un id uguale che punta a un altro servizio resta dell'utente. Verificato su omp 19.6.0: legge `models.json` prima di `models.yml` (le due copie vanno scritte insieme, come fa gia' il salvataggio dei provider). [sessione provider]

RAM-019…021, 2026-12-14. La chat appartiene alla cartella di lavoro, non al nome del ramo: un checkout segue HEAD nella stessa chat, creare un riferimento non assegna un agente. Solo la delega a una cartella separata apre un lavoro indipendente. Chiusura reversibile ed eliminazione esplicita sono gesti distinti. Un push non esegue eliminazioni differite. [sessione 01a27492]

R-MI-07: per recuperare una chat remota terminata vale il processo confermato dalla macchina proprietaria per progetto e corsia, non la conversazione memorizzata dal viewer. Se il processo non esiste più, il riaggancio non ne crea uno nuovo. [sessione 01a27907]

NLC-011 — Usare il profilo Cargo nightly su tutte le piattaforme solo per le Nightly: meno ottimizzazione del codice applicativo in cambio di build più brevi. Stabile invariata. In CI compilare e verificare separatamente sullo stesso commit, con pubblicazione subordinata a tutti i controlli. [sessione 01a27a6e]

## Cambio rapido di progetto: vista assestata (2026-12-16, S80)

Richiesta: «Invalida solo montaggi e anteprime speculative superati. Riusa l'ultima vista locale coerente, altrimenti struttura neutra; nessun contenuto del progetto sbagliato.» Decisione: due tempi per il progetto attivo. projectStore.activeId cambia subito (tessere, chat gia' montata, composer); projectSettle.id arriva dopo e governa albero, editor, superfici del centro, anteprime Lab, rami, stato Git, coda, sottoscrizione dei subagenti, ritiro notifiche e precedenza di apertura della sessione. Con il modificatore tenuto (Ctrl+Tab, salto per numero, Ctrl+Alt+frecce) si assesta al rilascio o dopo 350 ms di pausa; altrimenti dopo il disegno della chat. Perche' il modificatore: a ritmo umano (100-250 ms fra i tasti) un ritardo di un frame non salta nulla, mentre il rilascio di Ctrl segna la fine dello scorrimento. Costo accettato: nel cambio singolo da tastiera albero ed editor arrivano dopo il rilascio (+70/+100 ms misurati), la chat prima. Nessuna sessione, evento o salvataggio viene fermato. [sessione 01a27ddb]

Coda di progetto — Il salvataggio rapido serve sia da promemoria sia per raccogliere correzioni da affrontare in un’unica conversazione. Maurizio: «devo essere io che decido il quando». Mantenere le domande dell’agente e la possibilità di programmare l’avvio a un’ora o al reset della quota. La pianificazione autonoma della giornata non è l’obiettivo del redesign. [sessione 01a28877]

Coda — Raccolte facoltative su richiesta (C). «Mentre scrivo un task voglio pensare solo a scrivere il task»: nessuna classificazione richiesta al salvataggio. Si può tornare sullo stesso incarico per completarne prompt e direttive prima di avviarlo. L’agente aiuta in seguito a raggruppare e riordinare le richieste e a individuare iniziative collegate. [sessione 01a28877]

Coda — Riutilizzare la gestione della coda già disponibile a omp. Distinguere «crea un unico task» da «esegui»: il risultato della preparazione può essere un incarico modificabile con riferimenti, da affidare in seguito a un altro modello anche al reset della quota. [sessione 01a28877]

Coda — Conservare l’editor a destra: per la coda usare solo barra laterale o colonna centrale della chat. Rendere riconoscibili gli argomenti a colpo d’occhio. Distinguere la composizione iniziale e la scrittura dei task dalla risposta in una conversazione, dove il composer in fondo resta appropriato. [sessione 01a28877]

Chat vuota — Maurizio chiede «task salvati in coda» per avviarne uno o gestirli in linguaggio naturale. Per valutare la disposizione usare code quotidiane e storico di altri progetti, non la coda eccezionale di Studio. [sessione 01a28877]

Coda — «Mi piace di più la vista a bacheca»: direzione preferita per la vista centrale, da alleggerire. Non è approvazione definitiva della grafica. [sessione 01a28877]

Coda — «Interagisco sempre col composer»: mantenere File/Git/Agente → Coda, logo omp, comandi e indicatori; passaggio animato dello stesso campo a task. Modello visibile, direttive al passaggio, programmazione rapida, suggerimenti pertinenti al contenuto. Evitare il pulsante + Task in testata e la sola coppia di schede Chat/Coda. [sessione 01a28877]

Coda — Da provare nella v4: laterale ordinata per esecuzione, chat vuota orientata alla ripresa, bacheca per argomento. La richiesta «applica le modifiche consigliate al prototipo» riguarda la simulazione, non l’approvazione della versione definitiva. [sessione 01a28877]

2026-12-18 — Nella conversazione la scrollbar nativa sparisce: la rotaia delle tacche ha un cursore trascinabile e le tacche stanno sulla stessa scala dello scroll; il clic fuori dal cursore salta in quel punto (scelta dell'utente nel modulo, CMP-073). Le altre aree tengono la scrollbar nativa con scrollbar-gutter: stable. Badge inline del composer grandi quanto il testo: si alza l'interlinea, non si rimpicciolisce il badge (CMP-069). L'avviso di copie divergenti tace durante il sync e mentre una sessione lavora (R-MI-93). [sessione 01a289ba]

Storico Git (S52, S54; RAM-019…021) — Maurizio approva C: Lavori e Versioni come due viste collegate. «Un lavoro sia fatto su più sessioni, o più lavori sono stati fatti in un’unica sessione»: nessuna equivalenza fra lavoro, chat e commit. L’uso personale di main non descrive quello di omp: rendere visibile durante il lavoro quando l’agente passa a un altro ramo, non solo nel resoconto finale. Modalità di raggruppamento e presentazione ancora da scegliere. [sessione 01a292af]

Storico (S26, S54, RSE-001…007) — Maurizio approva il riconoscimento congiunto Studio + agente. Argomento e sessione non bastano a identificare il lavoro: distinguere la prosecuzione di un obiettivo incompiuto dalla modifica o dal rifacimento di un risultato già ottenuto. Nel 99% dei casi apre una nuova chat e chiede all’agente di recuperare il contesto. Conservare la ripresa della sessione precisa dopo un’interruzione o per ritrovare prototipi e ambiente aperto. [sessione 01a292af]

Home e storico (S26, CMP-063, RSE-001…007) — Maurizio chiede «recupera ultima sessione» con un clic come primo suggerimento nella chat vuota, prima dei task, se la sessione non era completata. Da precisare quando considerarla incompleta. Non consulta direttamente Diario e documenti: servono al contesto dell’agente. Favorevole a valutare un’unica vista per sessioni, commit e push, senza decidere ora la disposizione. [sessione 01a292af]

Git / GitHub Actions — Maurizio consulta GitHub «quasi ogni volta che rilasciamo una Nightly» per vedere in tempo reale se la build fallisce. Mostrare in Studio avanzamento ed esito delle Actions senza dover aprire il sito. Distinguere le esecuzioni GitHub dalla pubblicazione locale. [sessione 01a292af]

GitHub Actions — Approvata D: monitoraggio configurabile per progetto, con scelta dei workflow, degli esiti e dei canali (anche Companion e Remote). Per OMP Studio comportamento iniziale C: notificare sia il successo sia il fallimento. Non estendere automaticamente questa preferenza agli altri progetti. [sessione 01a292af]

Storico Git — Il caso abituale è «fissa quello che hai rotto in questa versione», non tornare indietro. Maurizio vuole riconoscere la versione e chiedere la correzione in chat, senza azioni suggerite sulla voce. Il ripristino resta un intento distinto, da non dedurre dalla segnalazione di un problema. [sessione 01a292af]

Perimetro del rifacimento: «Finiamo la cosa di Git e delle sessioni». L’accorpamento iniziale dei task non definisce il perimetro: editor escluso da questa discussione. La disposizione della vista comune resta una proposta. [sessione 01a292af]

Git e storico: approvata la direzione C per il prototipo HTML direttamente su main, senza Laboratorio. Stato del repository e build sopra il registro per lavoro, con ricerca e viste Sessioni e Commit (RAM-023…026). [sessione 01a292af]

RAM-027 — Approvata la colonna File / Git e storico / Coda del prototipo. Coda accessibile direttamente; sessioni in Git e storico. Regole e skill e Progetto restano nel menu … con indicatore delle proposte in attesa. [sessione 01a292af]

RAM-023…027 — Lo storico collega lavori, sessioni e commit con riferimenti espliciti del Diario. [lavoro Titolo] identico indica una continuazione; una correzione successiva ha un titolo distinto. La Home usa il turno interrotto, non il titolo della chat. Scelta C per gli avvisi di successo ed errore solo sul repository di Studio; Companion e Remote su richiesta. Fonte: approvazione del prototipo e via libera allo sviluppo il 20/12/2026. [sessione 01a292af]

Ask S33 — Scelta e nota costituiscono una sola risposta: se la condizione non è realizzabile, chiedere prima di procedere. Una nota non restringe un permesso indivisibile. Poiché l’utente sceglie spesso la proposta più vicina e la corregge, il clic lascia la domanda aperta e mostra «Aggiungi nota o immagine» sotto la scelta. Invio fuori dal testo o clic su un’altra domanda per avanzare, senza inviare il modulo. Decisione progettuale, non ancora implementata. [sessione 01a29498]

Ask S31–S33 (ASK-002/012) — Vista compatta come in Tern: una domanda aperta, accesso diretto alle altre e «Espandi tutto». Se serve, la scheda sopra il composer cresce fino a quasi tutta la colonna; la si riduce manualmente per rileggere la chat. Ogni domanda ripiegata mostra scelta, numero di foto e anteprima della nota, in due righe complessive al massimo. Riaprendola si legge la nota intera. Scelte approvate, non ancora implementate. [sessione 01a29498]

Ask (ASK-015…021): consigli non selezionati, valori attuali solo se verificabili, nota con N, domanda rapida in due gesti e mazzo per idee indipendenti. «Chiedi chiarimenti» richiede testo specifico nello stesso invio delle altre risposte, senza consenso sul punto aperto. Consentiti solo lavori indipendenti già autorizzati. Spiegazioni libere, nessuna tabella imposta. [sessione 01a29498]

Ask ASK-022/023: confermati «Consigliata» e una domanda aperta alla volta. «Altro...» deve essere una normale opzione con testo attenuato e il questionario deve essere interamente utilizzabile da tastiera. Mappa dei tasti proposta nella v2, non ancora approvata. [sessione 01a29498]

Ask ASK-025/026: richiesti mazzo grafico utilizzabile da tastiera e selettori personalizzati con focus interno distinto dalla scelta, riempimento animato e trama discreta in tinta col tema. La v4 propone i tasti e la forma visiva, non ancora approvati. [sessione 01a29498]

## Fluidità e consistenza delle interazioni (2026-12-21)

«Sobrio quando è fermo, vivo quando lo tocchi». Prendere da iPhone la cura della risposta al gesto e da Notion la semplicità iniziale senza ridurre le funzioni. Valutare insieme prestazioni e coerenza, partendo da coda ed editor. Confrontare i comportamenti in un campionario interattivo prima di estenderli a Studio. [sessione 01a2983d]

Revolut è il terzo riferimento, specificamente per il feedback delle azioni: «mi piace molto come feedback». [sessione 01a2983d]

Studio Design (S12) diventa lo strumento che unisce e sostituisce anteprime in chat e Laboratorio: «potrebbe essere proprio questo lo strumento che unisce e sostituisce i prototipi e i laboratori». Due ritmi: rapido in chat («mi è molto rapido partire subito in prototipo») e dedicato in parallelo («quando so che ci vorrà tempo e nel frattempo voglio fare altro nel main»). Prototipi in HTML per tutti i progetti, con una regola di traduzione per progetto verso il suo applicativo (firmware, ASP.NET, web, iOS). Il prototipo approvato diventa una specifica congelata e versionata da soddisfare riga per riga, con confronto finale affiancato. Si parte dalla superficie; contratto e base del prototipo sono scelte interne affidate all'agente («li vedi tu»). [sessione 01a2991c]

Studio Design non sarà un programma esterno: «deve essere una cosa integrata in studio, non può essere una cosa esterna». Escluso Doop (AGPL, app server separata). Restano due strade: integrare il codice di OpenPaper (MIT) il più possibile, oppure usarlo come riferimento e riscrivere dentro Studio. Priorità di Maurizio: «uno strumento che funzioni, che funzioni bene per la gente, per me e dentro studio». Prototipo v1 della superficie in pausa finché non è scelta la base. [sessione 01a2991c]

S69 / R-MI-94: il riferimento è progetto + ramo, non la macchina. Tutte le postazioni autorizzate seguono la stessa esecuzione senza passaggio esclusivo del controllo. Rami diversi possono lavorare su macchine diverse. [sessione 01a299d7]

Eccezione S69 / R-MI-94: se la postazione che eseguiva il lavoro non è raggiungibile, consentire un nuovo avvio locale solo su conferma esplicita dopo aver segnalato il rischio di due esecuzioni. Non basta perdere la connessione per considerare libero un ramo. [sessione 01a299d7]

S70 / R-MI-95: per brevi interruzioni, ricevuta di ammissione sulla macchina di esecuzione senza contenuti e bozza locale con allegati, massimo 24 ore. Niente reinvio automatico se manca la prova; non progettare una modalità offline. [sessione 01a299d7]

Postazioni e Remote, questionario unico S69–75: continuità per ramo prima di editor, scambio, telefono, diagnostica e ricollegamento. Vista fissa manuale, confronto su disco, vassoio 25 MB/30 minuti, QR senza privilegi aggiuntivi, cattura autorizzata per telefono. Confrontare solo compatibilità e versioni su richiesta, mai carico o memoria. Piano in docs/requisiti/multi-istanza.md e remote-mobile.md. [sessione 01a299d7]

Agenti personali (2026-12-22): ogni conversazione ha un solo conduttore, utente o client MCP. Chi avvia il lavoro conduce; le domande vanno a chi conduce («l'interfaccia sarà sempre con hermes se ho iniziato il lavoro con hermes»). Un clic in Studio passa il controllo all'utente, il client lo riprende solo se glielo si chiede. Supera la regola dell'8 dicembre «risponde solo Maurizio in Studio». Scartati perché sproporzionati all'uso (5 lavori in tutto): deleghe a scadenza, sequenze, simulazione dei permessi, archivio immagini, note alla consegna. [sessione 01a29dcd]

Chat e memoria (2026-12-22, S24/S29/S30/S91): «Controlla» parte solo con un clic e Studio ricontrolla citazioni e prove del modello; un'azione senza modifiche o comandi riusciti resta «solo dichiarata». La ricerca del diario copre decisioni e requisiti, con nomi precedenti e validità. Scartati: gesto a due dita per diramare (il pulsante c'è già), tasti per ripetere le frasi al lettore di schermo, frasi sbiadite senza prova, controllo automatico a ogni risposta, postille automatiche e segnalazione delle regole poco usate. [sessione 01a29dcd]

Editor e codice (2026-12-22, S59/S60): l'editor serve a leggere e controllare, non è un secondo posto da cui scrivere (0 selezioni in 371 messaggi). Dopo una modifica esterna si resta sullo stesso codice; «Trova usi» e i nomi da ricontrollare in «Controlla» usano la ricerca nel testo, dichiarata come tale, e tacciono sugli omonimi. Scartati: «Segui l'agente», riquadro dentro l'editor, analisi semantica per linguaggio, ricerca delle modifiche a parole. [sessione 01a29dcd]

Companion (2026-12-22, S76-S78): serve a due cose, salvare un task al volo e rispondere senza tornare in Studio, soprattutto sul PC Windows di lavoro con la finestra sempre visibile. Il «letto» lo decide solo la finestra principale. Un progetto chiuso si sceglie solo con # esplicito. Silenzio per progetto, senza soglie né statistiche (circa 7 domande al giorno). Scartati: sala d'attesa, «non ora», riepilogo al rientro, bilancio delle interruzioni, ascolto e risposta a voce. [sessione 01a29dcd]

Browser: Studio osserva il percorso dell'agente (eventi e screenshot delle celle eval) e non interviene. Niente controllo prima dell'invio di un modulo: non potendo fermare il clic darebbe falsa sicurezza. Pannello live rimosso; BRW-001…005 valgono solo se Studio avrà un proprio Chromium. [sessione 01a2a3ad]

Aggiornamenti (AGG, 2026-12-23) — Finestra unica nella scena del π di pietra, scelta da Maurizio dopo quattro prototipi. Il riavvio su questo computer si chiede sempre, mai da solo; gli altri si riavviano quando sono liberi. Scarico solo manuale. Nessuna finestra di novità automatica: solo un avviso in barra. Rimosse una per una, con conferma: domanda automatica per omp altrove, finestre di aggiornamento e novità di omp, conferme separate, doppio pulsante in barra. Nightly 1.12.0.N: base sulla prossima minor, numero letto dalla Nightly pubblicata. [sessione 01a2a3ad]

Subagenti: Studio li mostra, omp li gestisce (2026-12-23, S87/S88). Maurizio: i task di quell'esplorazione li ha inseriti l'agente, non lui; molte cose le fa gia' omp. Obiettivo: chat piu' pulita, sincera e trasparente possibile. Studio visualizza subagenti, guasti e attese; non li riprende, non li riassegna e non li dirige. Scartate M61, M77 (tentativo pilota), M83, M84 (cassa separata) e M92; di M81 resta la sola scheda informativa. Prima di progettare un task nato da quell'esplorazione, verificare se omp lo copre gia'. [sessione 01a2a3ad]

## 2026-12-24 — Prestazioni del cambio di ramo (PERF-020)

Le chat fuori schermo si nascondono con content-visibility e clip-path, non con visibility: le proprietà ereditate costringono WebKit a ricalcolare ogni discendente. Niente :has() strutturale sopra contenuti che cambiano in streaming: valeva metà della CPU. La vista si assesta per corsia: chat subito, albero ed editor un frame dopo; un gesto in quel frame assesta prima di agire. Le misure si prendono su WKWebView: Chromium sottostima di 3-4 volte. PreviewRenderHost resta a import statico: riemettere un evento Tauri globale poteva arrivare ad altre finestre. [sessione 01a2a781]

Uso di Studio (2026-12-25): le statistiche delle funzioni servono a decidere cosa migliorare e restano sul computer, senza telemetria. Si salvano totali giornalieri e non singoli eventi; si contano i gesti riusciti e mai i controlli automatici; l'elenco delle funzioni è esplicito (src/lib/usage/catalog.ts) perché solo così si vedono anche le mai usate. Una funzione nuova va aggiunta al catalogo. [richiesta di Maurizio 2026-12-25]

- La prossima stabile sarà la 2.0.0, non la 1.12.0: scelta dell'utente del 2026-12-25 per la quantità di funzioni aggiunte dalla 1.11.0. Prima si prova la Nightly del 25/12; immagini delle novità, note complete e pubblicazione sono nel task 7b14007d. [sessione corrente]

Studio Design, revisione dopo il primo uso reale: una versione per richiesta dell'utente (i salvataggi restano nascosti), elenco in un popover, varianti come tavole vicine nella stessa versione. Il feedback resta in chat: «Porta in chat» sostituisce note e voti sulla tavola (SD-006 → SD-019). La versione in prova non si ricarica quando ne arriva una nuova. Studio Design è la prima scelta anche quando si chiede «prototipo» o «anteprima»; studio_preview resta come riserva. [sessione 01a2b191]

Regole di design per l'agente: prima richiesta e preferenze dell'utente, poi DESIGN.md e PRODUCT.md correnti, poi lo stile reale del progetto, infine una base di Studio dichiarata (shadcn/ui, linee guida Vercel, skill Anthropic quando serve carattere). Studio non crea più .omp/preview.md: era una copia che invecchiava. Dopo un'approvazione l'agente propone di aggiornare i documenti, senza farlo da solo. [sessione 01a2b191]

Per la stabile 2.0.0 il relay personale resta sul canale nightly per scelta dell’utente. Il sito si verifica solo in locale: il nome omp-studio.pages.dev è occupato da un sito estraneo e non è configurato un progetto Pages di Studio. Hosting rinviato a un lavoro separato. [sessione 01a2b79c]

2026-12-27 — Task GUI: Salva crea un task normale con i valori predefiniti, senza passaggi «Da rivedere» o «Pronto». Se attivo, l’auto-avvio può prenderlo subito. L’utente non usa l’auto-avvio e preferisce poter annotare al volo e perfezionare dopo. Risolve la domanda del 27/12 sul salvataggio rapido. [sessione 01a2b8a1]

Task GUI, 27/12 — Priorità di modifica indicate dall’utente: testo, modello, direttive; programmazione rara. Durante la scrittura l’agente può aspettare e non deve prendere il focus. Composer progressivo da confrontare in prototipo, non ancora scelto. [sessione 01a2b8a1]

Task GUI, 27/12 — Per il prototipo, in creazione e modifica: Invio va a capo, Ctrl+Invio salva, Esc salva e torna alla chat. Salvataggio diretto senza anteprima e seconda conferma (CMP-004: l’utente segnala una schermata vuota). Da distinguere dalla rimozione dell’ispezione facoltativa. Nessuna modifica all’app in questa fase. [sessione 01a2b8a1]

Task GUI, 27/12 — L’utente sceglie B: direttive attive fuori dal testo, in una riga sotto il composer, rimovibili e selezionabili anche tramite /. [sessione 01a2b8a1]

Task GUI, 27/12 — Preparazione intelligente: tre livelli selezionabili come per la riscrittura (Redattore, Ricercatore, Analista). Può recuperare contesto anche dalle conversazioni precedenti del progetto per risparmiare ricerca al modello principale. Inizialmente mostra sempre originale e proposta affiancati all’avvio manuale di un task preparato, con scelta della versione. Eventuali altre modalità di confronto da valutare dopo l’uso. [sessione 01a2b8a1]

Task GUI, 27/12 — Un clic sulla riga del task apre la modifica; solo Avvia richiede la partenza. Se la riscrittura è pronta, proporla già in modifica per poterla salvare senza avviare. Per inserimenti consecutivi si riusa Nuovo task: nessuna azione dedicata Salva e crea un altro. [sessione 01a2b8a1]

Task GUI, 27/12 — L’utente conferma «salvare sempre alla chiusura»: Salva, Esc, X e Torna alla chat salvano e chiudono il task. Il confronto delle riscritture resta nella colonna chat: originale e proposta affiancati se la larghezza lo consente, altrimenti originale sopra e proposta sotto, senza occupare l’editor. [sessione 01a2b8a1]

- 2026-12-28 — Nightly numerate sull'ultima stabile (2.0.0.N), perché Maurizio sceglie solo al rilascio fra patch e minor. Nei file resta la patch successiva (`2.0.1-nightly.N`), altrimenti semver le metterebbe prima della stabile. Passaggio: la prossima è 2.1.0.3, che porta il nuovo ordine a chi ha una 2.1.0.x; poi 2.0.0.4. Sostituisce AGG-009 con AGG-011. [sessione 01a2bc01]

28/12 — CPN-007: il riconoscimento delle domande senza ask esce solo dalla Companion. Resta nella finestra principale (stato, notifiche, pausa della coda) e su Remote, perché la richiesta riguardava la Companion. [sessione 01a2bc35]

Domande ask riprese (ASK-033/034, 2026-12-28): omp non riapre via RPC una chiamata ask chiusa (ask_reanswer_unsupported), quindi la ripresenta il comando interno /studio-ask di studio-ask.ts e la risposta parte come messaggio studio-ask-answer, mostrato come esito della domanda originale. La cerca l'estensione nel file della sessione e non la GUI, perché dopo un'uccisione secca omp la toglie dallo storico. [sessione 01a2bcac]

Studio Design, rifinitura del 2026-12-28: ogni design e' una scheda dell'editor, senza selettore interno (SD-033); barra in tre zone versione / tavola / azioni (SD-032); costruzione mostrata con lo «scavo» della pietra in caratteri, solo dove il contenuto esiste davvero (SD-031). La velocita' dell'agente viene prima della resa: a parti solo le tavole nuove o rifatte in buona parte, con piu' subagenti in parallelo sulla stessa versione (SD-035, SD-036). publish_boards e' sempre caricato come strumento diretto, circa 900 token per chat, perche' come comando bash i suoi argomenti non arrivano in streaming. [sessione 01a2bcb9]

## Selettore modelli e contorni di fuoco (28/12/2026)

Selettore modelli: l'utente ha scelto la C1, provider in colonna a sinistra e riga del modello in uso in tinta leggera del tema. Scartate: spunta (lascia vuoto lo spazio a destra di tutte le righe), linea e scritta, tessera col logo (ripete il logo del provider a ogni modello). Testo trovato: fondo nel colore del tema, che si allunga e si ritira sotto le lettere; niente ambra. Design «selettore-modelli», non ancora implementata. Contorni di fuoco: tolti da app e Remote su richiesta («toglimi sta cosa che mi dà fastidio ovunque»), sostituiti da un velo neutro da tastiera (GRA-022). [sessione 01a2bdd2]

Selettore modelli C1 implementato il 28/12/2026 (GRA-023, GRA-024) ovunque si sceglie un modello, Remote compreso, con il testo trovato animato in tutte le ricerche. Scelte tecniche: fasce assolute dietro a un nodo di testo intero (niente mark, l'ellissi resta), misurate solo per le righe in vista; elenco modelli montato 100 righe per volta, perche' con 600 modelli ogni lettera costava circa mezzo secondo in sviluppo e ora 10-75 ms. [sessione 01a2bdd2]

Unione dei task (CMP-088, sostituisce CMP-075), 28/12/2026 — Maurizio: gli originali non si devono vedere più né in coda né su Remote, ma testi e immagini restano per l'agente. Li toglie Studio al salvataggio (con Annulla), non l'agente a fine lavoro. Tolti con conferma l'interruttore di eliminazione e «Unisci con…»: riscrive la preparazione «Al salvataggio», con regole per le unioni, e la proposta chiede sempre conferma. Titolo: provvisorio subito, definitivo nella stessa risposta della riscrittura, nessuna chiamata dedicata. I testi di partenza viaggiano in un blocco [Merged Requests] che la chat nasconde, come [Editor Context]. [sessione corrente]

Studio Design come dialogo (SD-037…041, 2026-12-28), approvato da Maurizio. Prima bozze e scelta, poi rifiniture e codice; nuovo strumento try_board per provare le tavole. Gli eventi sono emulati nell'iframe sandbox di Studio e non in un browser vero: un focus() reale toglierebbe la tastiera a chi scrive nell'app; hover e fuoco sono attributi con le regole CSS raddoppiate. Il browser dell'agente resta libero per app vera e siti, fermato solo sui file delle tavole. Le tavole nuove si scrivono nello strumento e non in un file, perché htmlPath non si vede in costruzione. Risolve la domanda aperta dello stesso giorno. [sessione 01a2be3b]

## Attese e consumo di risorse degli agenti

2026-12-28. Misure sullo storico di 30 giorni e sul Mac da 8 GB.
- Libreria Rust solo `rlib`, senza doctest né test di `main.rs`: `staticlib` e `cdylib` servono solo ad Android e iOS, e la `.a` occupava 1,26 GB a variante. Profilo dev con soli numeri di riga (`CARGO_PROFILE_DEV_DEBUG=full` per una sessione di debugger).
- Dichiarazioni dei messaggi ricavate dal testo generato da Paraglide (`scripts/paraglide-declarations.mjs`), perché `--emit-ts-declarations` ha costo quadratico su un modulo unico. Se lo schema cambia si torna da soli al generatore ufficiale.
- `npm run prune:target` legge il formato di Cargo 1.100 (`build/<pacchetto>/<hash>`) e segue le impronte: toglie le versioni superate dell'app e le dipendenze che nessuno usa.
- Scartato `svelte-check --incremental`: 5 s invece di 20, ma con errori introdotti apposta ne segnala 14 su 45 (tace su Chat.svelte, Composer.svelte e sui componenti cancellati). Da riprovare solo con una versione che superi questa prova. [riesaminare: svelte-check 5] [sessione 01a2be82]

2026-12-29 — Studio Remote, schermata principale: scelta la direzione A «Solo ciò che conta» fra tre tavole (scartate B, pannello per progetto, e C, composer fisso nella Home). Priorità dell'utente: far partire una nuova chat sulla macchina giusta e vedere a che punto sono i rami al lavoro. Al telefono arrivano solo i rami aperti in Studio (R-REM-40). Chieste anche coda del progetto e Studio Design sul telefono; la struttura attuale di Remote non è un vincolo. [sessione 01a2c255]

2026-12-29 — Rami in parallelo, direzione scelta da Maurizio su Studio Design («Rami in parallelo»); interfaccia completa ancora da approvare, app non toccata. Il + apre subito una chat vuota: il ramo nasce all'invio in una cartella sua e il nome lo dà un modello veloce (scartati nome nella barra e riquadro col compito). L'unione la fa Studio con Git, non un agente; l'agente del ramo risolve solo i conflitti, poi serve la conferma dell'utente. Se main ha una domanda aperta l'unione aspetta, con «Unisci adesso» se i file sono diversi. Dopo l'unione il ramo si elimina da solo con «Annulla» (cambia RAM-015); i file locali rimasti si conservano 30 giorni; sull'altro computer si elimina solo se lì non c'è lavoro in più. Rimozioni confermate: finestra «Nuovo ramo», avviso flottante sopra la barra, domanda «Eliminare il ramo?». [sessione 01a2c319]

2026-12-29 — Studio Remote: Maurizio conferma che Stop compare solo a campo vuoto, un solo pulsante alla volta («solo a campo vuoto odio i due pulsanti»; R-REM-29 invariato). Non riproporre Stop accanto a Invia. In valutazione la tavola «Remote rifatto» e cinque confronti con T3 Code e Codex (design remote-schermata-principale, V2). [sessione 01a2c255]

## Rami in parallelo: scelte definitive

Rami in parallelo, V3 approvata il 29/12/2026 e implementata nelle tre tappe. Il + apre una chat vuota normale; ramo e cartella nascono col primo messaggio. In barra solo nome e un segno, il resto nel popover. Tre forme in chat: blocco se serve una decisione, pillola con al massimo Annulla se sta succedendo, riga se e' successo. L'unione la fa Studio, prima del prossimo task in coda; con una domanda di main si aspetta. Conflitti risolti dall'agente del ramo, poi decide l'utente («Parlane con main» o «Unisci così»). Dopo l'unione cartella e ramo si tolgono senza domande e restano ripristinabili 30 giorni in refs/studio/closed. Altro computer e GitHub: si elimina solo cio' che e' gia' dentro l'unione. Sostituisce «interfaccia completa ancora da approvare». [sessione 01a2c319]

2026-12-29 — Studio Remote, revisione dopo il confronto con T3 Code e Codex (scelte di Maurizio). Scartati: sezione «Al lavoro» trasversale (Studio lavora per progetto), schermata delle modifiche ai file, invio in attesa e gestione del telefono senza rete («se sono offline non posso neanche aprirla»). Confermati: elenco dei progetti con sotto i rami e gli ingressi a Coda, Design e Storico; un solo «Nuova chat» in fondo, senza progetto né macchina scritti, al posto di «+ Nuovo»; «Nuova chat» come prima voce di ogni progetto; domande dell'agente una per volta in un pannello fermo con un solo pulsante. Le righe cambiate restano nei passaggi, chiusi. Tavola «Remote rifatto», V3, in attesa di conferma. [sessione 01a2c255]

2026-12-30 — Avvio dei task dal ramo aperto (RAM-040), richiesta di Maurizio. «Avvia» premuto guardando un ramo parte in quel ramo, anche se il task ne ha salvato un altro; se il ramo sta lavorando ne nasce uno nuovo. Il ramo salvato resta valido dalla copia principale, nell'editor del task (dove è scritto nella frase) e per gli avvii automatici, programmati o dal telefono. [sessione corrente]

2026-12-30 — Subagenti e quote (scelte di Maurizio). Studio puo' cambiare il modello di un subagente al lancio, solo a quota esaurita e solo per i subagenti: riserva dall'agente, poi dal ruolo task; se il modello lo ha chiesto l'utente, blocca e chiede. E' un'eccezione a «Subagenti: Studio li mostra, omp li gestisce» (2026-12-23). Scartato retry.usageAwareFallback di omp: varrebbe anche per la chat principale e userebbe la catena default. I messaggi fra agenti escono dal flusso della chat; forma da scegliere sulle tavole «Subagenti · dialogo e dettaglio». Tolto .omp/config.yml del progetto, che faceva aspettare il reset. [sessione 01a2c618]

2026-12-30 — Subagenti, confine della revisione (Maurizio): a riposo restano come oggi (riga in chat e segni sopra il composer). Si rivedono solo l'elenco che si espande e cio' che si apre cliccando un subagente. Scartate le quattro tavole V1 (scheda di squadra, cassetto, messaggi nel vassoio, linea del tempo). Riferimenti chiesti: T3 Code, Codex, Claude Code. [sessione 01a2c618]

2026-12-30 — Richieste di Maurizio. Toast dei commit e degli altri esiti fra copie solo nel loro progetto, mai in ritardo al ritorno (F41, R-MI-51). Palette / ordinata per usi degli ultimi 30 giorni, anche dei computer in linea; il nome scritto per intero resta primo e l'ordine non cambia a palette aperta (CMP-090). Studio Remote segue il tema del sistema per impostazione predefinita; «Studio» resta una scelta (R-REM-48). [sessione 01a2c696]

Opzione C di fine lavoro su main: «Commit e push senza build» sostituisce «Parcheggia» senza commit. Il lavoro resta in [Unreleased] ma ha un commit dedicato con le sole sue modifiche, già su main; niente build, versione o tag. Motivo, dall'utente: salvare lo stato e rendere più facile costruire il changelog quando una Nightly o una stabile raccoglie più lavori. Senza risposta non si committa. [sessione 01a2c6a3]

30/12/2026 — Intelligent UI, tabelle in chat (Design V2): Maurizio vuole che «in base al contenuto si mostri nel modo migliore». Gli piacciono le viste 01–06, compresa la griglia minimale con menu integrato. La 07 Confronto resta aperta: teme che perda efficacia nella colonna stretta. Gradimento visivo, non approvazione di un algoritmo o di modifiche a GRA-016. [sessione 01a2c6a6]

30/12/2026 — Intelligent UI, Design «Tabelle in chat», tavola 08: Maurizio sceglie A per il confronto stretto («sì meglio A»): una soluzione alla volta con vantaggio e limite entrambi visibili, senza cambiare criterio. La scelta riguarda la disposizione, non la classificazione. [sessione 01a2c6a6]

2026-12-30 — Toast dall'altro computer (IMP-006), richiesta di Maurizio. Il salvataggio della sessione segue la regola della coda: toast solo per errore o dopo 10 secondi senza conferma. Le conferme di prompt, file e sync Git si annunciano una volta sola: vivono un minuto e prima ogni cambio di ramo le rimostrava. Il pannello delle macchine continua a mostrare tutto. Prova con due computer da fare. [sessione 01a2c6c7]

30/12/2026, GRA-026/027: «scartiamolo, teniamo pure smol». Solo per le tabelle, escluso Apple Intelligence dopo le prove singole (32/134 contro 89/134). Regole prima, poi @smol solo per i dubbi in risposte visibili e concluse, griglia se non applicabile. Solo locale non autorizza chiamate esterne. Le altre funzioni di intelligenza locale restano invariate. [sessione 01a2c6a6]

2026-12-30 — Passaggio fra macchine (R-MI-81). Scelta di Maurizio con la tavola «Passaggio di macchina» V4: il velo del cambio macchina vive nel corpo della colonna GUI, sotto le schede Terminale · GUI, non più a tutto schermo sopra le colonne; vetro leggero con fondo al 32% e sfocatura 6 px del contenuto sotto, niente dither, grana o bordi ASCII (provati e scartati). Scena ASCII, rotta, fasi, tempi, stato in attesa e movimento ridotto restano del 2026-12-03. Sostituita la direzione A «velo a tutto schermo» del 2026-12-03. Specifica V4 di 23 righe in Studio Design; implementazione e verifica nell'app da fare. [sessione 01a2c6f0]

30/12/2026 — Studio Design (SD-048): una richiesta esplicita di implementare la variante discussa vale come approvazione, perché chiederla di nuovo sulla lavagna interrompe il lavoro. Il solo gradimento non basta. Resta la conferma manuale. [sessione 01a2c89f]

31/12/2026 — Studio Design, SD-049…051. Maurizio approva «ok allora facciamolo!» per ridurre la riscrittura e mantenere la fedeltà. Componenti Svelte 5 e React come ingressi alternativi di publish_boards; la versione conserva HTML, CSS e JavaScript compilati per restare indipendente dal progetto corrente. Nessun avvio dell’app, installazione o esecuzione dei plugin del progetto. [sessione 01a2cb15]

Instabox (instabox.sh) valutato per la CI il 2026-12-31: non adottato, si resta sui runner GitHub. Il piano Free offre una sola macchina Linux 4 vCPU / 8 GiB alla volta; niente macOS (solo piani a pagamento) e nessuna etichetta CI Windows documentata. Il tempo lo decide Windows: nella Nightly 52947541563 i gate Linux finiscono alle 10:27:33 e l'ultimo job Windows alle 10:30:07; nella stabile 2.0.2 (run 52768338315) la build Linux finisce 7 minuti prima di quella Windows (17 min). Anche job Linux istantanei non anticiperebbero l'uscita. In piu': l'immagine CI e' Ubuntu 24.04, mentre deb e AppImage si compilano su 22.04 per restare compatibili con sistemi piu' vecchi; gli snapshot preparati sono rifiutati nei repository pubblici; la CPU Free puo' essere ridotta. Velocita' della macchina non misurata: manca il login. CLI e skill installate sul Mac per usi fuori dalla CI. Conferma il punto 7 della decisione NLC-012/013. [applies to: CI Nightly e stabile, piano Free di Instabox] [review: se Instabox offre runner Windows per GitHub Actions, o se i job Linux diventano il collo di bottiglia] [sessione 01a2ccc2]

Nightly senza picchi (NLC-014…018), 2026-12-31. Fonte utente: «Sicuramente facciamo questi accorgimenti», «il Mac è sempre acceso quindi la build la può fare sempre lui», «non bloccare la Nightly per gli avvisi di sicurezza». I picchi venivano da run rossi rilanciati e da runner macOS mai assegnati, non dalla velocità dei runner. Quindi: controlli su main a ogni push, changelog e bundle Design nei controlli rapidi, commit bocciato non rilanciabile, Nightly dal PC affidata per intero al Mac, avvisi di sicurezza bloccanti solo per la stabile. Costo accettato: una Nightly avviata a mano solo in cloud non contiene il DMG. Da verificare: primo push, delega reale PC→Mac. [sessione 01a2ccc2]

Impostazioni, IMP-001: confermata A esclusivamente per la colonna sinistra. Tutte le voci in elenco, gruppi sempre espansi per non dover indovinare la categoria. «Vedi anche» appartiene al contenuto destro selezionato, non al piede del modal. Nessuna approvazione dei contenuti delle schede: si procede una alla volta, partendo da Generale. [applies to: Navigazione del modal Impostazioni] [sessione 01a2d127]

Preferenza confermata P-03: per i menu a discesa usare sempre componenti Studio e non i dropdown del sistema. Per la revisione delle Impostazioni usare una lavagna per voce, perché la lavagna unica con 70 tavole rallenta. [sessione 01a2d127]

Impostazioni 01 · Generale V1 approvata dall’utente: sei preferenze (lingua, avvio, cartella, chiusura con task, barra laterale, percorso browser in Design). Specifica Studio Design S-01…07. Approvazione limitata a Generale, non alla distribuzione delle altre schede. [sessione 01a2d127]

Impostazioni Chat: Maurizio preferisce B, con anteprima e opzioni avanzate. Per la larghezza mostrare direttamente entrambe le alternative con icone; per le altre scelte brevi valutare selettori visibili quando le etichette entrano. La proposta V4 resta da valutare. [sessione 01a2d127]

Approvata Chat V5: Invio e coda confluisce in Chat, struttura B con anteprima reattiva e opzioni avanzate. Nei sette selettori la scelta attiva si distingue dal fondo, senza sottolineatura. [sessione 01a2d127]

Confermata Impostazioni 04 · Aspetto V3, B affiancata. La scelta non muove il tema né la lista, la miniatura di Studio cambia palette in 420 ms salvo movimento ridotto. Animazioni integrate in Aspetto; colonne e vista coda raggiungibili dai collegamenti contestuali. Conferma del design, non rimozione di funzionalità. [sessione 01a2d127]

Confermata Notifiche V2, C · Confronto: anteprime selezionabili Solo progetto e Con domanda, avviso sull’icona indipendente dal banner, test e gestione permessi nativi (COM-018). [sessione 01a2d127]

Companion nelle Impostazioni (2027-01-01, CPN-012…014): niente voce di menu, la sezione sta in Generale. Rimossa su richiesta di Maurizio la scelta su come nasconderla: se non è fissata si chiude sempre con Esc o clic fuori. Al suo posto scorciatoia globale configurabile e spiegazione della finestra. Niente prova interattiva. [sessione 01a2d127]

Approvata Impostazioni 01 · Generale V3 (2027-01-01): lingua resta un menu perché potranno aggiungersene altre; prima apertura e chiusura del progetto diventano selettori visibili con icone; sezione Companion inclusa. Companion fissata: Esc non la chiude più, solo scorciatoia o puntina (CPN-012). [sessione 01a2d127]

Confermata Impostazioni 08 · Cattura V2, variante A: tre schede illustrate Area, Finestra, Studio e una riga per la scorciatoia, con lo stesso registratore di Companion. Cattura resta una voce del menu. [sessione 01a2d127]

Impostazioni 13 · Assistente (2027-01-01): Maurizio preferisce A (con esempio). Per i modelli dei messaggi usare il selettore di Remote (chip con logo, nome e ThinkingMeter; pannello ModelPickerList + ReasoningSlider): modello e riserva sulla stessa riga, quindi due righe con due modelli. Servono spiegazioni come per Companion. V3 da approvare. [sessione 01a2d127]

Prestazioni: gix per le sole letture Git (stato, differenze, ignorati); scritture e rete restano a git. Motivo: su Windows ogni avvio di git.exe viene ispezionato dall'antivirus. Dell'elenco degli ignorati resta solo la cartella più alta, che è ciò che usa l'albero. Ritorno: perfLegacy.gix. [sessione 01a2d1ab]

Design e prototipi del Laboratorio in una WebView separata solo su macOS (PERF-030), con una copia di wry 0.55.1 in vendor perché una WebView figlia portava Studio davanti al programma in uso. Motivi e condizione di uscita in docs/DECISIONS.md sul ramo studio-performance. Ritorno: perfLegacy.stage. [applies to: macOS] [review: wry attiva l'app solo per le finestre nuove] [sessione 01a2d1ab]

Approvata Assistente V4: Apple Intelligence accanto ai modelli dei messaggi sui Mac compatibili (LOC-001). In Processi in background resta il rimando. La preparazione dei task resta in Assistente e usa omp. Modello, ragionamento e riserva su una riga per funzione. [sessione 01a2d127]

Comandi: scelta A con descrizione e opzioni per comando. Vincolo per l’implementazione: riusare la resa del composer reale 1:1, non mantenere una copia grafica separata. Il trascinamento apre lo spazio di inserimento senza bordo colorato. Allineamento a sinistra o vicino a Invio. La riga macchina come destinazione aggiuntiva resta da valutare. [sessione 01a2d127]

Confermata Comandi V3: inclusa la terza destinazione per i comandi accanto al selettore macchina, visibile solo se serve. Resta il vincolo di usare il composer reale 1:1 nell’app. [sessione 01a2d127]

Suggerimenti: preferita A «per l’elenco completo». Richiesto «uno switch globale per attivare o disattivare completamente i suggerimenti»: comprende testi fissi, scorciatoie e generazione delle proposte, senza perdere la configurazione. [sessione 01a2d127]

Suggerimenti, richiesta «anche i testi fissi devono essere eliminabili, completamente gestibili»: ammettere elenco vuoto persistente, compresi i tre iniziali; switch globale a fianco del titolo. Richiesta generazione dei testi fissi analizzando le chat dell’utente. V4 propone revisione esplicita, distinta dalle proposte dinamiche. [sessione 01a2d127]

Suggerimenti V4 confermata («ok perfetto»): generazione AI di testi fissi solo su richiesta, sui messaggi dell’utente e non sulle risposte dell’agente, con revisione prima di aggiungere i testi selezionati. [sessione 01a2d127]

Impostazioni Task: richiesta «l’argomento principale è i Task». Priorità a vista coda, avvio automatico e riscrittura condivisa con Assistente. Selezione a badge come in topbar con Globale per primo, progetti scorrevoli. Richiesta gestione completa, inclusa eliminazione delle direttive iniziali. Proposta Studio Design 16 V3. [sessione 01a2d127]

Task, «ok fai questi ritocchi ci stanno»: unica sede per la riscrittura dei task, rimando da Assistente, pulsante Gestisci progetti per auto-avvio, badge direttive attive, ruolo e ragionamento in un selettore con ripristino separato. Per le preferenze di progetto, ripristino del singolo valore oltre a quello complessivo. [sessione 01a2d127]

Confermate Task V4 e Assistente V5 («perfetto procediamo pure prossimo step»). Riscrittura dei task in Task, rimando da Assistente. Specifiche congelate nelle lavagne 16 e 13. [sessione 01a2d127]

Editor e terminale, scelta A («io preferisco A […] elenco dei font disponibili cercabile […] poi nel codice deve funzionare così»). Nell’app il selettore Studio deve enumerare a runtime le famiglie installate sul computer in uso, ricercabili per nome, non un elenco fisso né un campo libero. Scelte indipendenti per editor e terminale, anteprima e ripristino del predefinito. [sessione 01a2d127]

Confermata Editor e terminale V3 («ok sì confermato così»), specifica congelata nella lavagna 17. Obbligatorio il catalogo dinamico dei caratteri della macchina. [sessione 01a2d127]

Barra progetti V2: approvata A («sì mi piace A ottima»), barra interattiva in alto e opzioni visibili. Al passaggio la preferenza controlla i titoli dei task, non il totale. [sessione 01a2d127]

Confermata GitHub V3, variante A con elenco richiuso («ok sì va bene A con elenco richiuso»): repository come utente/repository, un solo scorrimento, elenco disponibile anche senza account. [sessione 01a2d127]

Impostazioni, Processi in background diviso in due («farei così C, dividere le due sezioni»): la voce diventa Prestazioni, in Attività e diagnosi; i titoli automatici passano in Assistente (V6). Nessun rimando ai titoli da Prestazioni. L elenco dei comandi è un esempio e va indicato come tale. [sessione 01a2d127]

Impostazioni, 21 Dispositivi: approvata la variante A. Panoramica e Mappa diventano una schermata sola, la mappa fa da elenco, abbinamento guidato e guida al server con file Docker generati. Il collegamento senza server si esplora in un task separato: vale solo sulla stessa rete; da lontano servirebbe Tailscale facoltativo (escluso sul PC aziendale da R44) oppure il server. Fonte: risposta di Maurizio in chat. [sessione 01a2d127]

Impostazioni, 22 Accesso agenti: approvata la variante A. Un agente su un altro computer deve stare sulla stessa rete, locale o Tailscale: vincolo accettato da Maurizio. SSH nel prototipo è provvisorio: il metodo definitivo si sceglie in un task di esplorazione. La guida suggerisce gli indirizzi rilevati, distinti fra rete locale e Tailscale. Fonte: risposta di Maurizio in chat. [sessione 01a2d127]

Impostazioni, 23 Aggiornamenti: approvata la variante B. Motivo di Maurizio: le Impostazioni sono già un modal, quindi la pagina mostra la stessa grafica della finestra Aggiornamenti senza aprirne una seconda, con in più canale e controllo automatico. La finestra dalla barra in basso resta invariata. Fonte: risposta in chat. [sessione 01a2d127]

Impostazioni, 24 Statistiche e 25 Uso di Studio: approvata la variante A (Un anno). Maurizio conferma la rimozione della voce Uso di Studio dal menu: togliamo la voce dal menu e teniamo tutto dentro statistiche. Nessuna funzione tolta: USO-001…009 e IMP-010 si spostano in Statistiche. La lavagna 25 non serve più. Il registro dei requisiti si aggiorna con la realizzazione. Fonte: risposta in chat. [sessione 01a2d127]

Impostazioni, 26 Studio Doctor: approvata la variante A con area e guida Permessi di macOS, chiesta da Maurizio perché i permessi sono uno dei problemi maggiori su Mac. Una cattura fallita per il permesso porta alla stessa guida. Fonte: risposta in chat. [sessione 01a2d127]

Impostazioni, 09 Modelli: Maurizio conferma di togliere la voce Modelli dal menu (sì molto meglio, ha senso così). Motivo: doppione di Ruoli, e da lì non si sceglie il modello della chat. Destinazioni: assegnazioni e avvisi di salute in Ruoli; ricerca, contesto e prezzo nel selettore dei modelli; aggiornamento elenco e modelli visibili in Provider; quota finita e /model aprono il selettore nella chat. Nuova funzione: nascondere modelli dai selettori, solo in Studio, senza usare enabledModels di omp che bloccherebbe ruoli e riserve. Ordine del gruppo: Ruoli, Provider, Modelli gratuiti (questi da valutare dentro Ruoli). [sessione 01a2d127]

**Impostazioni, Ruoli: scelta la variante A Elenco** (lavagna impostazioni-10-ruoli V2). Prima voce del menu; modello e prima riserva sulla stessa riga; creazione, rinomina ed eliminazione dei ruoli personalizzati; scelte immediate con Annulla. **File di contesto aggiuntivi** (contextFiles.extra) passa da Ruoli a Chat, confermato. Fonte: utente in chat: «sì preferisco A, mi sembra ottimo tutto. Va bene aggiungere quel file di contesto aggiuntivi a chat». [sessione 01a2d127]

**Impostazioni, Provider: scelta la variante C Due colonne** con interruttore in testata, Controlla accesso accanto all’account, modelli nascosti in fondo. **Chiavi API in un campo di Studio** e non più solo nel terminale: cambia SET-040 (pty-only). **Login OAuth senza terminale** ovunque possibile, riusando src/lib/components/setup/setupLogin.svelte.ts; il terminale resta ripiego se omp lo richiede. Fonte: utente in chat, «voglio incollare chiavi API in campo di studio va benissimo». [sessione 01a2d127]

**Impostazioni, Provider approvata** (variante C, lavagna impostazioni-12-provider V3). **Apple Intelligence solo in Assistente**: fuori da Provider e dai selettori dei modelli, risolta la domanda aperta. Motivo: 4,1K di contesto in omp, uso diretto già presente in Studio, promessa Solo locale distinta. Fonte: utente in chat, «ok sì perfetto, molto meglio». [sessione 01a2d127]

**Impostazioni, Modelli gratuiti: scelta la variante A Pagina propria** (lavagna impostazioni-11-modelli-gratuiti). Un solo elenco di card selezionabili, Quando usare modelli gratuiti: a scelta dell’agente (agente free), Scout, Sonic, Task, Revisore, in background. Ordine dei modelli trascinabile al posto di Fissa. Sezione Provider gratuiti, non Da dove arrivano. Contenuti rivisti in attesa di conferma. Fonte: utente in chat. [sessione 01a2d127]

**Impostazioni: Ruoli, Provider e Modelli gratuiti condividono lo stesso stato** (lavagne 10, 11, 12). Provider mostra anche quelli solo gratuiti e permette di aggiungere un provider ai gratuiti. Ruoli mostra sotto il ruolo interessato quali subagenti sono passati ai gratuiti (scout e sonic da Veloce, task da Subagenti, reviewer da Ragionamento, secondo task.agentModelOverrides) e dentro Subagenti il modello di ognuno. Il subagente reviewer si chiama Reviewer, per non confonderlo con il ruolo Revisore (advisor). In attesa di conferma. Fonte: richiesta dell’utente in chat. [sessione 01a2d127]

**Impostazioni, Ruoli, Provider e Modelli gratuiti approvate e congelate** con i collegamenti fra le tre. Fonte: utente in chat, «ok secondo me ci siamo così, confermo». [sessione 01a2d127]

**Impostazioni: prototipo completo** (lavagna impostazioni-prototipo-completo), 21 voci approvate in una sola finestra navigabile; è il riferimento per l’implementazione. Menu: Modelli e account (Ruoli, Provider, Modelli gratuiti), Interfaccia (Generale, Aspetto, Notifiche, Cattura), Chat e task (Chat, Assistente, Comandi, Suggerimenti, Task), Progetti (Editor e terminale, Barra progetti, GitHub), Connessioni (Dispositivi, Accesso agenti, Aggiornamenti), Attività e diagnosi (Prestazioni, Statistiche, Studio Doctor). File di istruzioni (contextFiles.extra) aggiunto in Chat. Nomi dei ruoli uguali in Ruoli e Task; Provider al posto di Fornitori. Le lavagne singole restano come storia delle varianti. In attesa della conferma finale. Fonte: sessione di design in chat. [sessione 01a2d127]
