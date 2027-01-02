# Multi-istanza — registro dei requisiti

**Data dell'accordo:** 2026-11-12. **Decisione:** Gate R49 in [DECISIONS.md](../DECISIONS.md).
**Piano operativo:** «Piano Multi-istanza — Gate R49» in [PLAN.md](../PLAN.md).
**Stato generale:** requisiti registrati; trasporto scelto il 2026-11-16 (iroh con relay proprio, R-MI-16 e R-MI-17); MI00, MI01 e MI02 chiusi; Q3 e Q4 risolte il 2026-11-16 (F16); il resto del piano in corso in un unico lavoro.

Questo documento è la fonte di verità dei requisiti concordati. «Attivo» significa vincolante; implementazione e verifica sono indicate separatamente. Ogni verifica va registrata con data, scenario, risultato e riferimento alla prova.

## Fonti e motivazione

L'utente lavora su due computer, un PC Windows e un Mac, entrambi con Studio. Vuole guidare dalla finestra di uno i progetti che vivono sull'altro, come se fossero locali, e in seguito vedere una sola volta lo stesso progetto presente su entrambi e spostare il lavoro di un agente da una macchina all'altra. Studio Remote (Gate R44 e R48) resta com'è e serve un altro scopo: seguire e concludere il lavoro dal telefono.

Citazioni dell'utente dalla discussione del 2026-11-12:

- **F1 — Scenario guida:** «io sono sul mio pc windows, il mac è a casa acceso e con Studio aperto, io devo avere in topbar i miei progetti che ho aperto sul pc windows e poter aprire e gestire uno qualsiasi dei progetti che sono aperti sul mac».
- **F2 — Elenco e creazione:** «oltre che dalla finestra per aprire un progetto vedere anche l'elenco completo dei progetti sul mac che non sono aperti come schede lì, oltre che poter creare un nuovo progetto e decidere su quale macchina gira».
- **F3 — Parità:** «Devo avere il controllo completo del progetto, quindi quando sono sul mio pc windows all'apparenza che io stia interagendo con un progetto e agente che gira in locale o con un progetto e agente che gira sul mac all'occhio deve essere uguale, tutte le funzioni devono esistere e funzionare correttamente, l'unica cosa devo vedere sul badge del progetto che sta girando sul mac e non in locale».
- **F4 — Punto d'incontro:** «un servizio che gira su qualche sistema gratuito se possibile tipo cloudlfare workers o sistemi serverless che si rende disponibile da fare punto d'incontro, senza dover ragionare su account o roba simile ma solo una chiave da generare la prima volta e poi diventa connessione diretta».
- **F5 — Strade:** «l'opzione 6 è ovviamente la soluzione più completa, però capisco che rivoluzionerebbe studio proprio tantissimo e se può essere fatto a step è meglio. Escluderei la collab di omp, l'ssh e il sync continuo»; «come inizio ci sta questo, quindi la strada 1».
- **F6 — Progetto unico:** «se sia sul mac sia sul pc ho il progetto del mio sito web lo devo vedere una sola volta, non come due progetti diversi e devo decidere dove farlo partire, però il resto deve restare syncato ovvero worktree, task e storico sessioni».
- **F7 — Obiettivo lontano:** «istanze dello stesso progetto siano sincronizzate e si possa passare l'esecuzione di un agente da un computer all'altro».
- **F8 — Rete:** collegamento diretto fra due istanze «indipendentemente che siano sulla stessa rete o due reti esterne».
- **F9 — Proposte accettate:** dopo il confronto con T3 Code e le proposte dell'agente (stato della sessione agganciabile da più finestre, vista unita invece di replica, più vie per la stessa macchina, permessi per ambito, blocco sulle versioni incompatibili): «ok ci sta allora, procedi pure col prossimo step».
- **F10 — Gate:** «sì va bene superare il gate, registra pure tutto».
- **F11 — Macchina spenta (risposta a Q1):** «possiamo partire da niente, cioè vedere che il progetto è inaccessibile perché il mac è spento, secondo me ci sta però almeno poter registrare task in coda».
- **F12 — Programmazione scaduta alla consegna:** «si salva in coda e non parte da solo».
- **F13 — Relay su iroh (2026-11-15):** «potremmo riscrivere il relay facendo sì che si basi su iroh invece che sul nostro codice. Così che quella parte che ci fa comoda del passaggio in rete diretta se nella stessa rete o la criptografia end to end è già fatto da quello e noi ci aggiungiamo solo le nostre cose sopra».
- **F14 — Una finestra sola (2026-11-15):** «io ho una sola finestra di studio dove vedo un progetto in locale e un progetto in remoto e sono fisicamente uguali. Nel senso, posso farci su tutti e due le stesse identiche cose». Conferma R-MI-03 e R-MI-06.
- **F15 — Approvazione del trasporto (2026-11-16):** dopo la prova MI00 riuscita dall'ufficio e la proposta di registrare iroh come scelta di Q2 e di riscrivere R-MI-01/02: «direi ok per tutto, prendiamo per buono che gli altri casi funzionano come dovrebbero, questo dall'ufficio era il caso peggiore quindi siamo tranquilli».
- **F16 — Decisioni per l'implementazione completa (2026-11-16):** «ok procedi pure con implementare tutto, non fare step per step, fai tutto quello che manca». Scelte nel modulo della stessa sessione: lavoro nel working tree principale; quattro ambiti di permesso (Lettura sempre, Agenti, File e Git, Terminale) tutti accesi all'abbinamento, revocabili per macchina; interfaccia implementata direttamente senza anteprima (sezione «Altre istanze» nelle Impostazioni, badge della macchina nella barra, una scheda per macchina nel selettore dei progetti, chip nella barra di stato della macchina controllata); eccezioni a R-MI-06 approvate: «Apri nell'editor esterno»/«Mostra nella cartella» assenti sui progetti remoti e Browser Studio dal vivo escluso; l'aggiornamento di omp e di Studio della macchina remota **non** è un'eccezione e deve funzionare da remoto; «Nuova chat» o ripresa dallo storico da una finestra la fa seguire anche all'altra; stesso progetto = stesso `origin` normalizzato, altrimenti stesso primo commit; macchina proposta = l'ultima usata nel progetto, modificabile dal composer; spostamento a fine turno con `git bundle` (modifiche non committate comprese) e `.jsonl` con percorsi corretti.

- **F17 — Fase 2 approvata e stato condiviso (2026-11-17):** «io questo progetto omp-studio ce l'ho anche aperto sul mio pc windows ma ora come ora sono mostrati come due progetti diversi, anche se condividono lo stesso origin github». Scelte: fondere su origin git normalizzato; «di default le nuove chat partono sulla macchina fisica, ma devo poter impostare in qualche modo da gui di passare all'altra macchina. Anche sulla scrittura e salvataggio dei task devo poterlo segnare»; accettato che la fusione è di presentazione e che due working tree possono divergere, con avviso quando divergono. Segnalato anche il difetto di R-MI-18: «io ora sto interagendo su questo progetto che è sul mac dal mio pc windows, ma se guardo lo schermo del mac sulla finestra di studio questo progetto è fermo. Secondo me dovrebbe mostrare lo stesso uso, se no potrei far partire qualcosa in principale mentre in realtà ci sto lavorando da qua».

- **F18 — Correzione della macchina proposta (2026-11-17):** «sì teniamo allora macchina ultima usata, ovviamente il dubbio c'è solo su un progetto che esiste fisicamente su entrambi: su un progetto che c'è solo su una macchina partirà per forza su quella macchina». Ripristina F16 su questo punto: la macchina proposta per una chat o un task è **l'ultima usata nel progetto**, non la locale. Su un progetto presente su una sola macchina non c'è scelta: parte lì. Lo spostamento di un lavoro già avviato fra macchine resta la fase 3 (R-MI-14), fuori da questo lavoro.

- **F19 — Coda unificata, sessioni con badge, indicatore di macchina (2026-11-17):** «la coda deve unificarsi se il progetto è su più macchine, per cui ogni macchina si salva una copia della coda e quando una istanza salva un nuovo messaggio tutte le altre si aggiornano [...] su un task non si vede di che macchina è, è sempre di tutte quelle con quel progetto. Lo storico sessioni invece sì, mostra un badge [...] su un progetto che è solo su una macchina invece sia coda che sessioni sappiamo essere solo di quella macchina»; «possiamo mettere sotto il composer un piccolo indicatore che mostra su quale computer sta girando, cliccandolo si può cambiare. Questo si userà poi anche per il passaggio della sessione aperta da una macchina all'altra, in un momento dove è fermo».
  Scelte nel modulo della stessa sessione: **la coda si replica** su tutte le macchine col progetto con aggiornamento in tempo reale in entrambe le direzioni (creazione, modifica, avvio); **l'avvio lo fa una sola macchina**, quella designata per il progetto, perché l'auto-avvio locale su più copie avvierebbe lo stesso task due volte; **conflitti di modifica: vince l'ultima modifica** (per campo, con orologio); ordine di lavoro: prima l'indicatore sotto il composer, poi lo storico sessioni con badge, poi la coda.
  Nota: F19 cambia R-MI-12 come era registrato («i dati non si replicano», Q1 del 2026-11-12). La replica vale **solo per la coda dei task**, che non è codice di lavoro; worktree e file restano non sincronizzati.

- **F20 — Auto-avvio esclusivo per progetto (2026-11-17):** «l'auto avvio su un progetto condiviso da più macchine si può impostare su solo una macchina, attivarlo su una macchina lo disattiva sulle altre e fa sì che i task partano in locale su quella macchina che ce l'ha attivo».
  Scelte nel modulo della stessa sessione: **anche i task programmati** seguono la stessa regola (partono solo dove l'auto-avvio è acceso, quindi cambia il comportamento attuale per cui la programmazione li faceva partire comunque); l'auto-avvio **si può accendere da un'altra macchina** (il comando viaggia al proprietario della copia, che accende il proprio e spegne gli altri); con la macchina designata **spenta** la coda aspetta, nessuno eredita il ruolo.
  F20 sostituisce la «macchina designata» di F19: la designazione non è un'impostazione separata, **è** l'auto-avvio acceso su quella copia.

- **F21 — Provenienza e azioni su barra e popover (2026-11-17):** revisione in anteprima (`proto/multi-istanza-topbar-popover.html`, `proto/multi-istanza-tessera-alternative.html`, `proto/multi-istanza-glifi.html`, locali). Sul badge della tessera: «così com'è non mi piace assolutamente né con la sigla né il badge. Perché per i nomi troppo lunghi va con i puntini [...] E anche per quelli che hanno più [...] computer». Fra sei alternative: «mi piace l'idea del A, glifo nudo», con icone disegnate per Studio invece di quelle di libreria («lo schermo [...] potrebbe essere confuso come per dire gira su questo computer»; i due fogli «sembra un tasto di copia»). Scelta: «per il punto uno la c, per il punto due la b, per il punto tre la a», con ambra più chiara sul tema chiaro e onde che partono dall'angolo dello schermo; conferma: «Perfetto così». Sulle domande della stessa discussione: chiudere e solo nascondere dalla finestra «entrambe le opzioni»; la macchina controllata «basta il chip nella barra di stato»; il selettore come «un'unica lista con un calderone dei progetti di tutte le macchine, con indicazioni e filtri»; la divergenza delle copie avvisata nel popover e «anche nella gui», perché «è abbastanza grave».

- **F22 — Anteprima e pannello del progetto (2026-11-17):** sulla prima proposta (`proto/multi-istanza-popover.html`): nell'anteprima «non mi piace che mi faccia solo vedere su due macchine in uso MacBook di Maurizio [...] sarebbe utile vedere su che macchina è in giro come prima cosa, e poi dire disponibile anche su»; nel pannello «c'è troppo testo con il percorso completo, i pulsanti non sono capibili». Fra tre alternative per ciascuno (`proto/multi-istanza-pannello.html`): «per l'anteprima l'opzione B con la macchina in testa, e invece per il pannello completo l'opzione C sotto vista».

- **F23 — Avviso, selettore, nascondi e chiudi (2026-11-17):** fra tre alternative per ciascun punto (`proto/multi-istanza-avviso-selettore.html`): «Per l'avviso, farei l'opzione B, la striscia sopra il composer. Per il selettore progetti, però, farei l'opzione C. Per nascondere il progetto, invece farei l'opzione A.»

- **F24 — Tessera unica anche per tastiera e stato (2026-11-18):** «su un progetto multi-istanza il ctrl tab non fa passare al prossimo progetto ma scorre da una macchina all'altra [...] il ctrl+tab dovrebbe contarli una sola volta. Possiamo valutare piuttosto una scorciatoia rapida per passare da una macchina all'altra»; «c'era il lavoro da rispondere su questo progetto sul macbook ma aprendo la tab da windows mi mostrava la sessione vuota sul pc windows invece di prendermi questa del mac». Scelte nel modulo della stessa sessione: `Ctrl+Alt+↑/↓` per le macchine, saltando quelle spente; la tessera apre prima la copia che aspetta una risposta; lo stato della tessera unisce tutte le copie (R-MI-24, R-MI-25, TPR-040).

- **F25 — Copie sincronizzate via git (2026-11-18):** «secondo me è meglio avere il sync con git, perché tipo adesso sto facendo un lavoro dal pc windows sul mac, ora mi dice che le copie divergono ma appunto, devono syncarsi. Secondo me dovremmo fare che un progetto ha copie che divergono solo nel momento in cui su una macchina si fa una modifica in esterno o offline o solo in locale per cui non c'è modo di aggiornare git e ottenere la stessa versione su tutte le macchine». Scelte nel modulo della stessa sessione: i commit viaggiano **direttamente fra le macchine** sul collegamento, senza passare da GitHub; le modifiche non committate si spostano **solo al cambio di macchina** con «Porta qui le modifiche»; la copia indietro si aggiorna **solo con fast-forward, pulita e senza agente al lavoro**, altrimenti resta «da aggiornare»; nuova regola di divergenza (sotto R-MI-22); **nessun push automatico** su origin; requisiti e piano prima del codice (R-MI-26, R-MI-27, R-MI-28; risolve Q6, sostituisce la regola Q5).

- **F26 — Casi limite (2026-11-20):** dopo il piano dei casi limite proposto nella sessione: «Direi che come ordine va bene. Saltiamo pure il punto di test»; sulla sospensione: «il Mac voglio che resti sveglio sempre, ma in teoria resta sveglio sempre già di suo»; «le notifiche. Va bene la macchina usata per ultima»; «fork senza origin. Va bene a chiedere conferma»; «maiuscole nei branch, le segnali come divergenza»; «tieni tutto fermo senza commit, facciamo poi un'unica build finale». Decisioni registrate: niente intervento di Studio sulla sospensione (il Mac resta sveglio per impostazione del sistema); test di integrazione con due istanze simulate esclusi da questo lavoro.

- **F27 — Esecuzione su un'altra macchina e build Nightly distribuita (2026-11-21):** sulla build distribuita proposta nell'esplorazione del 2026-11-20: «non basterebbe avere che la build quando la lancio sul Mac, vede se c'è un computer Windows collegato, lancia la build anche sul computer Windows dello stesso commit, e poi si riprende il file una volta che ha finito. Così comunque l'invio [su GitHub] lo fa solo uno dei due [...] il flusso è solo il Mac che dice al computer Windows di eseguire un comando e aspetta. Il Mac aspetta e legge il risultato e si prende il file»; sul canale della domanda: «ovviamente deve essere una funzione esclusiva di studio [...] Questa cosa di fare la build su entrambe le macchine è una specifica interpretazione della funzione di esecuzione di codice da una macchina all'altra». Scelte nei moduli della stessa sessione: prima la primitiva «Esegui su macchina», la build ne è il primo uso; se l'altra macchina manca all'avvio Studio chiede con un proprio dialogo (attendi senza limite, cloud, solo la mia piattaforma), se la sua build fallisce a metà ripiego sul cloud; Linux sempre in cloud; log dell'altra macchina sia nell'output dello script sia in un pannello di Studio; basta l'ambito Terminale, senza conferma per comando; esecuzione in una cartella di lavoro dedicata al commit, una per progetto e riusata; lanciano script avviati da Studio e agenti (non l'utente dall'interfaccia né i task della coda); artefatti dichiarati da chi lancia; annullamento propagato; un job alla volta per progetto; Studio impedisce la sospensione della macchina finché un job remoto è in corso (deroga limitata alla decisione di F26).

- **F28 — Aggiornare l'altra macchina con un clic (2026-11-21):** completamento di R-MI-10 discusso dopo F27. Scelte nel modulo della stessa sessione: l'altra macchina si aggiorna alla stessa versione di chi lancia, se pubblicata, altrimenti all'ultima del canale di chi lancia, dicendolo prima; se lì c'è lavoro in corso scarica subito e installa e riavvia appena è libera; la proposta compare sulla tessera e nel pannello del progetto, nelle Impostazioni accanto alla macchina e a fine Nightly distribuita come «Aggiorna entrambe»; nessun aggiornamento automatico delle altre macchine.

- **F29 — Spostamento dell'agente, scelte aperte di R-MI-14 (2026-11-21):** scelte nel modulo della stessa sessione: la storia della sessione resta intatta e alla ripresa l'agente riceve una nota con la nuova radice del progetto e il sistema operativo; se il modello della sessione manca sulla destinazione Studio lo dice prima e propone il modello del ruolo predefinito di lì, con possibilità di annullare; la sessione di partenza resta nello storico in sola lettura con il rimando alla macchina di arrivo; lo spostamento si comanda dall'indicatore sotto il composer e da `Ctrl+Alt+↑/↓` su una sessione ferma, non da un tool dell'agente; si spostano anche le sessioni di una corsia.

- **F30 — Registro, anteprima, corsie, impostazioni di omp, chiave, decisioni condivise e ordine (2026-11-21):** dopo lo smistamento dei punti rimasti, tutti tenuti. Scelte nei moduli della stessa sessione: il registro delle azioni remote raccoglie ciò che cambia qualcosa o esegue, non le letture, si consulta in Impostazioni › Altre istanze anche da un'altra macchina, dura 30 giorni; l'anteprima del server di sviluppo si apre dai link `localhost:PORTA` e da «Apri porta…», nel Browser di Studio o in quello di sistema, con l'ambito Terminale; la corsia parte di base sulla macchina della sessione che la apre ma se ne può indicare un'altra, l'integrazione gira sulla macchina della corsia, le corsie di tutte le macchine stanno in un'unica barra; le impostazioni di omp (ruoli, agenti, skill, regole, server MCP senza token) si sincronizzano per file, vince l'ultima modifica, chiedendo se cambiate su entrambe, spente di base e accese per macchina e categoria; sui ruoli: «dobbiamo però ipotizzare di poter dire "ok questo ruolo lasciami modello X sul mac e modello Y sul pc"»; chiave sparita dal portachiavi con uscita guidata; decisioni «unisci / non unire» condivise fra le macchine, vince la più recente. Ordine di lavoro: registro, «Esegui su macchina», build distribuita, aggiornamento con un clic, chiave e decisioni condivise, anteprima, corsie, spostamento dell'agente, impostazioni di omp.

- **F31 — Gestione del progetto multi-istanza rivista (2026-11-23):** «ogni volta che apro studio su windows mi mostra i due progetti separati nella topbar invece che uniti, devo cliccare su uno per aggiornarlo»; «molte volte quando fa la build nightly poi aggiorna il diario e non committa quindi finisco con una modifica e mi dice che le copie divergono e non riesce a fare l'auto sync»; «Mancano poi feedback da sistema per quando sono su un progetto multi istanza per lo stato in tempo reale delle altre macchine, di eventuali sync in corso»; «C'è anche da ridisegnare da zero la schermata in impostazioni [...] collegare una macchina è difficile e scomodo e gestire le connessioni è brutto, in più ci sono due sezioni diverse per remote e per la multi istanza». Scelte nel modulo della stessa sessione: diario committato da chi lo scrive, avanzamento tollerante dei file sporchi non toccati, unione automatica del solo diario (cambia R-MI-27); chip «Macchine» nella barra di stato, sincronizzazione animata sul glifo con «sincronizzata N min fa», avvisi sugli eventi; una sola sezione «Dispositivi» con dettaglio per dispositivo e «Aggiungi dispositivo»; codice che porta relay e token, scoperta in rete locale con 6 cifre di conferma, codice corto fra reti diverse depositato sul relay di Studio Remote, codice del telefono generabile dal desktop; un solo «Server di collegamento» con gli indirizzi separati in «Avanzate»; implementazione diretta senza anteprima.

- **F32 — Il progetto condiviso deve sembrare locale (2026-11-24):** «ci sono ancora fastidi e attriti sui progetti condivisi da più istanze come questo. [...] io vorrei solo funzionasse e fosse tutto sempre aggiornato pronto per lavorare invece magari mi dice che devo fare la pull su windows perché ho fatto il lavoro sul mac e non la fa in automatico, ho fatto commit di una riga di diario e dal mac mi dice che sono versioni diverse, provo a cambiare macchina dove voglio far partire un agente e mi dice di aspettare la fine del lavoro ma è vuoto non sta facendo niente»; «per me deve diventare veramente una gestione talmente rapida che lavorare su un progetto multi-istanza o in remoto deve essere percepito esattamente come lavorare su un progetto locale». Dopo la revisione del codice e dei log, scelte nel modulo della stessa sessione: i commit arrivati su GitHub si applicano da soli, solo fast-forward e con le sicurezze della gemella; unione per righe del diario in ogni operazione git, diario committato a fine turno, unione del diario divergente fatta da qualunque macchina disponibile; divergenza di codice unita da sola quando git non trova conflitti, altrimenti «Risolvi» con un agente; cambio di macchina durante il turno prenotato per la fine del turno; modifiche non committate portate in automatico con «Annulla»; le altre macchine si aggiornano da sole quando sono libere, e «secondo me sarebbe da mostrare nel modal di aggiornamento di uno studio, se è collegato ad altri computer, una riga per macchina con "aggiorna" da poter triggherare»; push su GitHub sempre manuale, bloccato solo quando sarebbe rifiutato; tutto in un unico lavoro. Segnalato anche: «su mac ogni volta che apro studio mi compare il lucchetto di accesso portachiavi che mi chiede di mettere la password perché studio deve accedere al portachiavi, anche se faccio "sempre" ogni volta lo chiede».

- **F33 — omp allineato fra le macchine (2026-11-26):** «quando si aggiorna studio su un'altra macchina collegata dovrebbe chiedere di allineare anche omp, o quando aggiorno omp su un computer dovrebbe chiedere di aggiornare omp anche sugli altri collegati, con aggiornamento completo di riavvio dell'app per essere funzionale». Scelte nel modulo della stessa sessione: la domanda compare sulla macchina da cui si guarda («allineare omp su Windows?»), con «Aggiorna» e «Non ora»; dopo l'aggiornamento di omp Studio si riavvia del tutto, chiudendo ogni processo omp, solo quando la macchina è libera, sia in locale sia sulla macchina remota; dopo un aggiornamento di Studio su un'altra macchina vale la stessa regola al suo rientro; solo verso la versione più nuova, mai indietro, e un omp più nuovo altrove propone l'aggiornamento qui.

- **F34 — Attrito git zero fra le due macchine (2026-11-28):** «molti dei problemi che riscontro nascono lavorando su questo progetto tra windows e macbook, dove mi fa mille casini con git perché l'agente tocca qualcosa, non committa, committa, l'altro computer non pulla perché ha modifiche anche sue non committate e mi rompe sempre le palle, sta cosa deve sistemarsi una volta per tutte deve essere zero friction, alla fine sono sempre io che lavoro su questo progetto, da due macchine»; «secondo me nel momento in cui voglio fare qualcosa su un progetto e ci sono blocchi git per versioni diverse tra pc diversi dovrebbe esserci un pulsante che con un agente prende tutte le modifiche tra tutte le versioni, verifica tutto e allinea tutte le versioni con tutte le modifiche così poi può partire». Scelte nel modulo della stessa sessione: mai repository lasciato in conflitto; unione per righe di `CHANGELOG*.md` e `docs/progetto/*.md` in tutti i progetti; commit automatico a fine turno del solo lavoro dell'agente in tutti i progetti collegati fra macchine, con messaggio fisso senza costo; nessuno specchio continuo delle modifiche non committate (resta scartato).

- **F38 — La striscia delle copie solo a sessioni ferme (2026-12-18):** «quella striscia deve comparire solo se il progetto è in uso e sta lavorando da un altro computer, o tipo è stato lavorato da un altro computer. Supponiamo io faccio sempre i lavori sul Mac, apro Studio su Windows, apro il progetto. Per un attimo mi dice che le copie divergono. Poi però parte il sync di git automatico, quindi quella striscia lì non ha senso che compaia. Compare poi mentre la gente sta lavorando […] stai modificando i file, mi sembra ovvio. In quei casi non dovrebbe comparire. Dovrebbe comparire solo se, finita la sessione, non faccio un commit e inizio una nuova sessione».

- **F39 — Ripiego automatico sul cloud (2026-12-24):** «se non trova l'altro pc per fare la build apre un popup che sta lì in attesa e non fa nulla, io farei ok così che se non trova l'altro online chiede cosa fare ma con un timer che tipo 10 secondi fa partire poi la build su cloud che è il fallback migliore secondo me. Possiamo mettere il timer nel pulsante proprio così è chiaro».

- **F40 — Toast di presenza (2026-12-29):** «dobbiamo assolutamente rivedere i toast che compaiono quando l'altra macchina è in linea o salta perché sono fastidiosi e restano fermi». Nel modulo della stessa sessione: per le macchine inattive «Nessun toast: rimuovo questa parte di R-MI-51».

- **F41 — Toast dei commit solo nel progetto (2026-12-30):** «toast del commit da macbook air mi è arrivato mentre ero su un progetto solo sul windows […] deve vedersi solo se sono nel progetto studio non fuori».

- **F42 — Interrompere per trasferire (2026-12-30):** «se voglio trasferire una chat se l'agente (o subagenti) sono a lavoro dovrebbe propormi subito di interrompere, fare il passaggio e far ripartire se no sono bloccato»; dal task salvato lo stesso giorno: «di solito se chiedo il trasferimento c'è un motivo tipo che devo staccare questo pc e voglio che il lavoro continui dall'altra». Nasce da tre trasferimenti Windows → Mac falliti alle 16:57–17:00 con due subagenti ancora attivi dopo lo Stop.

Le sei strade valutate sono illustrate in `proto/multi-istanza-strade.html` (locale, fuori da git): è materiale di discussione, non un'anteprima di interfaccia approvata. F16 autorizza l'implementazione diretta dell'interfaccia secondo le convenzioni di Studio, senza un'ulteriore approvazione su anteprima.

## Stato dei requisiti

| ID | Fase | Stato del requisito | Implementazione | Verifica |
|---|---|---|---|---|
| R-MI-01 | 1 | Sostituito il 2026-11-16 da R-MI-16 (F15) | — | — |
| R-MI-02 | 1 | Sostituito il 2026-11-16 da R-MI-17 (F15) | — | — |
| R-MI-03 | 1 | Attivo, approvato il 2026-11-12 (F1, F3) | MI07: progetti dell'altra macchina in barra con badge, chat/albero/editor/Git/terminale instradati | 2026-11-16: test di proiezione `test/remote-projects.test.ts`; scenario con due istanze reali non eseguito |
| R-MI-04 | 1 | Attivo, approvato il 2026-11-12 (F2) | MI07: sezione per macchina nel selettore, cartelle aperte con `open_project` | 2026-11-16: solo verifica di compilazione; prova con l'utente da fare |
| R-MI-05 | 1 | Attivo, approvato il 2026-11-12 (F2) | Non iniziata | — |
| R-MI-06 | 1 | Attivo, approvato il 2026-11-12 (F3) | MI01+MI06+MI07: confine IPC, catalogo e instradamento per macchina; superfici remote (chat, albero, editor, Git, terminale) e selettore progetti; restano fuori le eccezioni approvate in F16 e i passi MI08–MI11 | 2026-11-16: 258 comandi censiti, nessun import IPC diretto residuo, tipi senza errori, 1.467 smoke test e 523 test Rust passati; giro completo di parità su progetto remoto non eseguito |
| R-MI-07 | 1 | Attivo, proposta accettata il 2026-11-12 (F1, F9) | MI02–MI04: eventi, terminale e domande in attesa distribuiti a più consumatori | 2026-11-16: test Rust di ripresa, terminale condiviso e risposta unica; scenario con due finestre reali non eseguito |
| R-MI-08 | 1 | Attivo, proposta accettata il 2026-11-12 (F3, F9) | Non iniziata | — |
| R-MI-09 | 1 | Attivo; ambiti confermati il 2026-11-16 (F16) | Abbinamento, revoca e controlli per comando scritti; 2026-11-20: confinamento dei percorsi per i peer senza Agenti né Terminale, su ogni comando (prima solo con tutti gli ambiti spenti); azioni host sulla coda confinate alle radici, `projectId` verificati; istantanee WIP leggibili solo con File e Git; indicatore e copertura completa ancora da integrare | 2026-11-16: test Rust mirati di autorizzazione e confinamento delle letture; 2026-11-20: vedi «Correzioni del 2026-11-20»; revoca su due istanze reali non provata |
| R-MI-10 | 1 | Attivo, proposta accettata il 2026-11-12 (F9); precisato da R-MI-38 | Compatibilità sulla versione stabile di base, snapshot ridotto per versioni incompatibili, indicazione e aggiornamento comandato tramite R-MI-38 | 2026-11-20: test Rust su compatibilità e snapshot ridotto; accettazione dell'aggiornamento non eseguita |
| R-MI-11 | 1 | Attivo, confermato il 2026-11-12 (F11) | MI02/MI03: ripresa senza buchi né duplicati, sessione e terminale vivi senza consumatori; ripresa delle superfici dal collegamento scritta | 2026-11-16: test Rust di ripresa; scenario di rete interrotta con due istanze reali ancora da eseguire |
| R-MI-12 | 2 | Attivo, approvato il 2026-11-12 (F6, F9, F11); fase 2 avviata in F17, F19, F20 | Fatto il 2026-11-17: identità per `origin`/primo commit (`repoSlug`/`rootCommit` in `git_upstream_status`), una tessera per repository (`projectOrder.unified`), **coda replicata** fra le copie (fusione per task, vince l'ultima modifica, `queueReplication.ts` + comandi `read_queue`/`write_queue`), **storico sessioni unificato con badge** della macchina (`sessionCopies.ts`) e scelta della macchina sul task (`StudioTask.machineId`). 2026-12-29: titolo generato fuori dal confronto degli istanti, con regola propria fra due copie (`takeRemoteTitle`) | 2026-11-17: 12 test su identità, 9 su fusione coda, 9 su sessioni, 13 su detentore; 1537 smoke, 529 Rust, clippy `-D warnings`, `npm run check` 0 errori, `npm run build` verde, relay `tsc` pulito. Prova con due macchine reali da fare. 2026-12-29: 7 casi sui titoli in `test/queue-replication.test.ts`; due computer reali da provare |
| R-MI-13 | 2 | Attivo, approvato il 2026-11-12 (F2, F6); macchina proposta in F18, indicatore in F19, auto-avvio esclusivo in F20 | Fatto il 2026-11-17: indicatore sotto il composer (`MachineIndicator`), auto-avvio acceso su una sola copia (`autoDispatchOwner.ts`), programmati compresi nella regola, comando `set_auto_dispatch` anche da remoto, macchina per task nel Task Editor. 2026-12-29: il task con un ramo proprio parte nella corsia appena creata (`canOpenForTask`); il motivo dell'attesa si legge nella coda | 2026-11-17: 13 test su proposta e cambio, 13 su detentore e accensione; verifiche come sopra. Prova con due macchine reali da fare. 2026-12-29: `test/automation-gate.test.ts`; avvio nell'app e due computer reali da provare |
| R-MI-14 | 3 | Attivo; trasferimento con bundle e JSONL confermato il 2026-11-16 (F16); scelte aperte e accettazione precisate il 2026-11-21 (F29) | Trasferimento attraverso `session_move.rs`, WIP Git e scelta «Continua su»; storico in sola lettura, con ripresa dalla destinazione | Accettazione non eseguita |
| R-MI-15 | 1 | Attivo, approvato il 2026-11-12 (F11, F12) | 2026-11-20: specchio della coda dei progetti remoti (`remoteQueue.ts`, `taskStore.applyHostQueues`): segue il riepilogo dell'host, le modifiche fatte qui partono con `write_queue` e restano «in attesa di …» (salvate fra i riavvii) finché l'host non le pubblica; orario già passato alla consegna → `missed` (F12); tessere ricostruite dall'ultimo riepilogo salvato (`remoteHostCache.ts`) quando l'altra macchina è spenta al riavvio. Corretto anche il difetto per cui la finestra leggeva e scriveva la coda remota sul proprio disco | 2026-11-20: 7 test in `test/remote-queue.test.ts`; scenario con due macchine reali da provare |
| R-MI-16 | 1 | Attivo, approvato il 2026-11-16 (F4, F13, F15) | MI05: endpoint iroh, chiavi persistenti, abbinamento con codice, revoca | 2026-11-16: abbinamento provato fuori dall'app (MI00); pannello su due installazioni reali non provato |
| R-MI-17 | 1 | Attivo, approvato il 2026-11-16 (F8, F13, F15) | MI05: endpoint e relay proprio configurabile con certificati di sistema | Trasporto provato fuori dall'app il 2026-11-16 (MI00): caso ufficio–casa riuscito; altri casi assunti (F15) |
| R-MI-18 | 1 | Attivo; segnalato il 2026-11-17 (F17) | Fatto il 2026-11-17: `src-tauri/src/link/activity.rs` osserva i frame del run e pubblica il riepilogo; frontend in `laneActivity.ts`, consumato da `laneAgentState` e `laneBusy`. 2026-12-29: una vista remota ferma non occupa la corsia; contano run, domanda in attesa, messaggio appena partito e 5 secondi dopo la fine di un turno | 2026-11-17: 6 test Rust sul tracker, 9 test TS sul riepilogo, 529 test Rust e 1485 smoke verdi; scenario con due finestre reali da provare. 2026-12-29: `test/lane-activity.test.ts`, `test/lanes-dispatch.test.ts`, test Rust di `link::activity`; due computer reali da provare |
| R-MI-19 | 1–2 | Attivo, approvato il 2026-11-17 (F21) | Fatto il 2026-11-17: `src/lib/ui/MachineGlyph.svelte`, tessera in `TopBar.svelte` (glifo, etichetta accessibile), rappresentante stabile in `projectOrder.unified`, token `--warn-glyph` (`app.css`, `theme.ts`) | 2026-11-17: `npm run check` 0 errori, 1554 smoke, build verde; glifi verificati in anteprima su tema scuro e chiaro; resa nell'app con due macchine reali da provare |
| R-MI-20 | 1–2 | Attivo, approvato il 2026-11-17 (F21, F23) | Fatto il 2026-11-17: «Nascondi da questa finestra» (`projectStore.hideRemote`, persistito come `hiddenRemoteProjects`) e vista «Chiudi progetto…» nel popover; comando `close_project` (ambito Agenti) verso la macchina che possiede la copia | 2026-11-17: tipi, smoke, `cargo check`, test Rust `link::`, relay `tsc`; scenario con due macchine reali da provare |
| R-MI-21 | 1 | Attivo, approvato il 2026-11-17 (F21, F23) | Fatto il 2026-11-17: `ProjectPicker.svelte` in tre gruppi con filtri per macchina; unione per repository in `pickerEntries.ts` (le cartelle remote portano `repo`) | 2026-11-17: 5 test in `test/picker-entries.test.ts`; elenco con due macchine reali da provare |
| R-MI-22 | 2 | Attivo; interfaccia approvata il 2026-11-17 (F23); regola sostituita il 2026-11-18 (F25, al posto di Q5); visibilità modificata il 2026-12-18 (F38, R-MI-93) | Fatto il 2026-11-17: striscia `CopyDivergenceStrip.svelte` sopra il composer, dettaglio nella vista Macchine. 2026-11-18: nuova regola in `projectCopies.ts` (commit propri su entrambe da `copySync.svelte.ts`, modifiche su almeno due copie). 2026-12-18: visibilità in `copyStripVisible` (R-MI-93): niente striscia durante il sync automatico o mentre una sessione lavora; R-MI-74 «Allinea tutto» invariato. Limite: i commit si confrontano solo dalla finestra che ha una copia locale del progetto | 2026-11-18: 6 test della regola in `test/project-copies.test.ts`; 2026-12-18: casi R-MI-93 in `test/project-copies.test.ts`; scenario con due copie reali da provare |
| R-MI-23 | 1–2 | Attivo, approvato il 2026-11-17 (F22) | Fatto il 2026-11-17: anteprima con la macchina in testa e «Anche su», riga e vista «Macchine» in `ProjectPopover.svelte`, stato condiviso in `projectMachines.svelte.ts`; l'auto-avvio delle copie remote ora arriva dal riepilogo dell'host | 2026-11-17: tipi, smoke e build verdi; prova con due macchine reali da fare |
| R-MI-24 | 2 | Attivo, approvato il 2026-11-18 (F24) | 2026-11-18: `tileCopy` in `projectCopies.ts`, stato unito in `projectActivity.ts`, `projectOrder.unified` | Scenario con due macchine reali da provare |
| R-MI-25 | 2 | Attivo, approvato il 2026-11-18 (F24) | 2026-11-18: `Ctrl+Alt+↑/↓` in `+page.svelte` sulle copie di `provenance()` | Scenario con due macchine reali da provare |
| R-MI-26 | 2 | Attivo, approvato il 2026-11-18 (F25) | Fatto il 2026-11-18 (MI21): `copy_sync_heads`/`copy_sync_bundle` (sola lettura, sull'altra macchina) e `copy_sync` in `src-tauri/src/github/copies.rs`; richiesta da Rust a Rust con `link::call_peer`; riferimenti `refs/studio/<macchina>/heads/*`; giri da `copySync.svelte.ts` al cambio delle cime e ogni minuto | 2026-11-18: 10 test Rust con due repository senza origin (`github::copies`); scenario con due macchine reali da provare |
| R-MI-27 | 2 | Attivo, approvato il 2026-11-18 (F25) | Fatto il 2026-11-18 (MI22): solo fast-forward in `advance`, cartelle occupate (agente al lavoro o in attesa anche da remoto, file non salvati, automazioni) passate dalla finestra proprietaria; «da aggiornare» nel glifo (punto sopra le frecce), nell'etichetta accessibile e nella vista Macchine | 2026-11-18: test Rust su cartella pulita/sporca/occupata, branch non in uso e worktree di corsia; scenario con agente al lavoro da provare |
| R-MI-28 | 2 | Attivo, approvato il 2026-11-18 (F25) | Fatto il 2026-11-18 (MI23): `copy_wip_snapshot`/`copy_wip_receive`/`copy_wip_finish`, orchestrazione in `copyMove.ts`, proposta in `switchCopy` (`+page.svelte`) dall'indicatore sotto il composer e da `Ctrl+Alt+↑/↓`; 2026-11-20: pulizia della partenza dall'istantanea, senza stash | 2026-11-18: test Rust su modifiche, file nuovi, cancellazioni, partenza cambiata e arrivo non allineato; scenario con due macchine da provare |
| R-MI-29 | 1 | Attivo, approvato il 2026-11-20 (F26) | 2026-11-21: `lastSeen` per macchina in `link/config.rs` (compatibile con i file precedenti), aggiornato all'hello e col battito; Impostazioni con «vista l'ultima volta», evidenza oltre 30 giorni e proposta di sostituzione per stesso nome dopo un nuovo abbinamento | 2026-11-21: test Rust di persistenza e compatibilità; scenario di reinstallazione reale da provare |
| R-MI-30 | 1 | Attivo, approvato il 2026-11-20 (F26) | 2026-11-21: `GET /ping` del relay con i certificati di sistema (`link/relay.rs`, endpoint verificato nel sorgente di iroh-relay 1.4.1), `relayReachable` nello stato, `offlineReason()`; etichetta «relay non raggiungibile da qui» in Impostazioni e nel pannello del progetto | 2026-11-21: `cargo test` e clippy verdi; prova con relay spento da fare |
| R-MI-31 | 1–2 | Attivo, approvato il 2026-11-20 (F26) | 2026-11-20: comando `system_idle_seconds` (macOS CoreGraphics, Windows `GetLastInputInfo`), decisione pura in `notificationPresence.ts`, applicata a notifiche di attenzione, heads-up, aggiornamenti Git e lampeggio dell'icona | 2026-11-20: 4 test in `test/notification-presence.test.ts`; scenario con due macchine reali da provare |
| R-MI-32 | 2 | Attivo, approvato il 2026-11-20 (F26); precisato da R-MI-44 | Copie senza origin unite solo per conferma; decisioni condivise in R-MI-44. La rinomina GitHub non separa le copie e si può aggiornare l'origin dal pannello del progetto | 2026-11-21: test TS su conferma e rinomina, test Rust su formato dell'indirizzo e slug; prova reale con rinomina su GitHub da fare |
| R-MI-33 | 2 | Attivo, approvato il 2026-11-20 (F26) | 2026-11-21: pacchetti aperti sull'host e letti a pezzi da 16 MB con verifica di dimensione e SHA-256 (`copy_*_bundle_chunk`), tetto di sicurezza 2 GiB, scrittura su disco man mano; stima `copy_wip_estimate` mostrata nella domanda di «Porta qui le modifiche»; disco pieno riconosciuto nei messaggi | 2026-11-21: test Rust (commit oltre un pezzo, pacchetto danneggiato, permesso WIP, stima); prova reale con un file grande fra le due macchine da fare |
| R-MI-34 | 1 | Attivo, approvato il 2026-11-20 (F26); precisato da R-MI-43 | Chiave nel portachiavi con migrazione verificata, ripiego su Linux, revoca propagata; uscita guidata quando manca la chiave in R-MI-43 | 2026-11-21: test Rust con portachiavi finto e regola della revoca; accettazione Keychain e Credential Manager non eseguita |
| R-MI-35 | 2 | Attivo, approvato il 2026-11-20 (F26) | 2026-11-21: `case_conflicts` in `copies.rs`: nomi che differiscono solo per maiuscole non si scaricano né si tracciano e tornano come `caseConflict`; divergenza `case` con la riga che nomina le due branch | 2026-11-21: test Rust con `Feature`/`feature`, test TS sulla regola di divergenza |
| R-MI-36 | 3 | Attivo, approvato il 2026-11-21 (F27) | Bridge `macchina_*`, worktree riusato a commit esatto, stato, log, annullamento e artefatti | Accettazione non eseguita |
| R-MI-37 | 3 | Attivo, approvato il 2026-11-21 (F27); dipende da R-MI-36 | Verifica della macchina candidata, coordinatore e worker con stesso commit e `build_id`, manifest unico, ripiego cloud; `--no-remote` per la prima Nightly | Accettazione con il PC collegato superata il 2026-12-02; dialogo con il PC spento da esercitare |
| R-MI-38 | 1 | Attivo, approvato il 2026-11-21 (F28); precisa R-MI-10 | Aggiornamento comandato, risoluzione sulla macchina di arrivo da GitHub, attesa di macchina libera | Accettazione non eseguita |
| R-MI-39 | 1 | Attivo, approvato il 2026-11-21 (F30); precisa R-MI-09 | Registro JSONL delle azioni remote, filtro per progetto, consultazione locale e remota, scadenza a 30 giorni | Accettazione non eseguita |
| R-MI-40 | 1 | Attivo, approvato il 2026-11-21 (F30); supera per questo caso l'esclusione del Browser di Studio di F16 | Inoltro loopback con ambito Terminale; apertura da link o porta manuale, in una finestra Studio isolata o nel browser di sistema | Accettazione non eseguita |
| R-MI-41 | 2 | Attivo, approvato il 2026-11-21 (F30) | Scelta della macchina nel menu delle corsie e in `corsia_avvia`; barra condivisa e integrazione gestita dall'host della corsia | Accettazione non eseguita |
| R-MI-42 | 2 | Attivo, approvato il 2026-11-21 (F30) | Opt-in per macchina e categoria, confronto per file e scelta in caso di conflitto, eccezioni locali per i ruoli, proiezione MCP senza `env` e `headers` | Accettazione non eseguita |
| R-MI-43 | 1 | Attivo, approvato il 2026-11-21 (F30); precisa R-MI-34 | Recupero guidato; la chiave viene ricontrollata prima di sostituire l'identità | Accettazione non eseguita |
| R-MI-44 | 2 | Attivo, approvato il 2026-11-21 (F30); precisa R-MI-32 | Decisioni per coppia replicate con lo snapshot e modificabili dal pannello; rifiuti rispettati anche fra più fork | Accettazione non eseguita |
| R-MI-45 | 2 | Attivo, segnalato il 2026-11-23 (F31); precisa R-MI-12 e R-MI-24 | 2026-11-24: identità nello snapshot desktop (`projection.svelte.ts`) e nel record salvato (`Project.identity`), `knownIdentityOf`, `upstreamFor(macchina, percorso)`, chiave `identityCacheKey`; giro d'avvio di `TopBar.svelte` che non si annulla e mette prima le copie senza identità | 2026-11-24: 6 test in `test/project-identity-startup.test.ts` (unione senza git, stesso percorso su due macchine, identità salvata); prova al riavvio su Windows da fare |
| R-MI-46 | 2 | Attivo, approvato il 2026-11-23 (F31) | 2026-11-24: `commitDocsFiles`/`commitDiary` in `extensions/studio-docs.ts` (`commit --only` sui soli percorsi scritti, salti con motivo nel risultato del tool, hook non saltati) | 2026-11-24: test in `test/studio-docs.test.ts` (file estraneo in stage resta fuori, HEAD staccato, merge in corso, fuori da git, cambio di archivio) |
| R-MI-47 | 2 | Attivo, approvato il 2026-11-23 (F31); precisa R-MI-27 | 2026-11-24: `move_branch`/`advance_with_snapshot`/`rollback_advance` in `copies.rs`; fusione anticipata con `git merge-tree --write-tree`, nessuna modifica se confligge | 2026-11-24: test Rust `github::copies` (file non toccato, riapplicazione pulita, conflitto con HEAD e file invariati, corsia) |
| R-MI-48 | 2 | Attivo, approvato il 2026-11-23 (F31); eccezione a R-MI-27 | 2026-11-24: `merge_journal_branch`/`journal_union_commit` in `copies.rs` (`merge-file --union`, genitori fissi, id macchina minore da `link::local_machine_id`), stato `mergedJournal`, attesa `journalPeer` | 2026-11-24: test Rust (unione dal minore, attesa e fast-forward del maggiore, divergenza con `src/`, nessun file fuori dal diario); prova su due macchine da fare |
| R-MI-49 | 1–2 | Attivo, approvato il 2026-11-23 (F31) | 2026-11-24: chip in `StatusBarChips.svelte`, `machines/MachinesPopover.svelte`, regole in `machineStatus.ts`, stato del giro in `copySync.svelte.ts`; chip della macchina verso `openDevice` | 2026-11-24: `test/machine-status.test.ts`; resa con macchine reali da provare |
| R-MI-50 | 2 | Attivo, approvato il 2026-11-23 (F31); precisa R-MI-19 e R-MI-23 | 2026-11-24: prop `syncing` di `MachineGlyph.svelte` (ferma con movimento ridotto), testo nell'anteprima di `ProjectPopover.svelte` | Da provare nell'app |
| R-MI-51 | 1–2 | Attivo, approvato il 2026-11-23 (F31); avvisi di presenza rimossi con conferma il 2026-12-29 (F40) | 2026-12-29: `machineAlerts.ts` (deduplica pura), `machineAlertFeed.svelte.ts`, `MachineOutageStrip.svelte`, mazzo `src/lib/ui/NoticeDeck.svelte` | 2026-12-29: `test/machine-alerts.test.ts`, `test/machine-alert-feed.test.ts`; prova con due macchine reali da fare |
| R-MI-52 | 1 | Attivo, approvato il 2026-11-23 (F31); sposta R-MI-29, R-MI-30, R-MI-38, R-MI-39, R-MI-42, R-MI-43 nella nuova sezione | 2026-11-24: `settings/devices/` (sezione, questo computer, dettaglio computer e telefono, aggiunta guidata, richiesta in arrivo, chiave mancante); `devices_set_name`; tolte `RemoteSection`/`InstancesSection` | 2026-11-24: tipi verdi; resa da provare nell'app |
| R-MI-53 | 1 | Attivo, approvato il 2026-11-23 (F31); precisa R-MI-16 | 2026-11-24: `PairingCode.relayToken`, adozione del relay in `link_pair`, errore `relay_mismatch` e `adoptRelay` | 2026-11-24: test Rust `link::` (adozione del relay); installazione nuova da provare |
| R-MI-54 | 1 | Attivo, approvato il 2026-11-23 (F31); precisa R-MI-16 | 2026-11-24: `link/discovery.rs` con `iroh-mdns-address-lookup`, ALPN `omp-studio/pair/1`, SAS `SHA-256(id minore‖id maggiore‖nonce) mod 10^6`; annuncio solo fra `link_discovery_start` e `stop` | 2026-11-24: test Rust (SAS uguale/diverso, rifiuto senza peer scritto); due macchine in LAN da provare |
| R-MI-55 | 1 | Attivo, approvato il 2026-11-23 (F31); precisa R-MI-16 | 2026-11-24: `link/depot.rs` (8 caratteri Crockford, Argon2id + AES-256-GCM), relay `POST /v1/host/mailbox` e `GET /v1/mailbox/:id` con ritiro unico, TTL 10 min, limite per indirizzo | 2026-11-24: test Rust (codice sbagliato) e `relay/test/pairing.test.ts`; relay distribuito su `studio.myapollo.it`: deposito con la credenziale del Mac, primo ritiro 200, secondo 404. Abbinamento fra due macchine da provare |
| R-MI-56 | 1 | Attivo, approvato il 2026-11-23 (F31); precisa R-MI-16 e R-MI-17 | 2026-11-24: `devices_set_server`, `GET /v1/host/info` dal relay con `RELAY_IROH_RELAY_URL` | 2026-11-24: test del relay; relay distribuito con `RELAY_IROH_RELAY_URL=https://iroh-relay.myapollo.it`: `GET /v1/host/info` con la credenziale del Mac restituisce l'indirizzo, senza credenziale 401 |
| R-MI-57 | 2 | Attivo, approvato il 2026-11-24 (F32); precisa R-MI-26 | 2026-11-24 (MI50): `busyPaths` in `copyBusy.ts` (cartelle del progetto, lavoro vero, `laneWorkingRemotely`); giri su fuoco, ritorno visibile, progetto attivato, macchina tornata in linea e cime delle gemelle rilette ogni 10 s (`copySyncStore.start`); nuovi tentativi 5 s→5 min e un solo avviso dopo tre fallimenti (`copySyncRetry.ts`) | 2026-11-24: `test/copy-busy.test.ts`, `test/copy-sync-retry.test.ts`; scenario con due macchine da provare |
| R-MI-58 | 2 | Attivo, approvato il 2026-11-24 (F32); cambia R-MI-26 («origin si legge come oggi») | 2026-11-24 (MI51): comando `git_fast_forward_upstream` in `copies.rs` (stesse guardie di `advance`, mai fetch/merge/rebase/reset/push); `checkRemote` lo chiama dopo il fetch e avvisa «N commit arrivati da GitHub»; fetch forzato al fuoco e dopo un avanzamento dalla gemella | 2026-11-24: test Rust `github::copies` (ff pulito, file sporco non toccato, file toccato riapplicato, conflitto intatto, branch non in uso, avanti e indietro); scenario reale da provare |
| R-MI-59 | 2 | Attivo, approvato il 2026-11-24 (F32); estende R-MI-48 | 2026-11-24 (MI52): `ensure_journal_union` scrive `docs/diario/** merge=union` in `<git-common-dir>/info/attributes`; chiamato da `copy_sync`, ogni `git_sync_repo`, ricezione dell'istantanea, riapplicazione e unione | 2026-11-24: test Rust (diario sporco riapplicato, pull con autostash senza nulla nello stash, idempotenza, corsie); verifica manuale su repository temporanei di `pull --rebase --autostash`, rebase e `merge-tree` |
| R-MI-60 | 2 | Attivo, approvato il 2026-11-24 (F32); precisa R-MI-46 | 2026-11-24 (MI52): hook `agent_end` in `extensions/studio-docs.ts` con `dirtyJournalFiles` e `commitDocsFiles` (salta laboratorio, sola lettura, diario locale) | 2026-11-24: 5 test in `test/studio-docs.test.ts` |
| R-MI-61 | 2 | Attivo, approvato il 2026-11-24 (F32); cambia R-MI-27 («mai merge»), R-MI-22 e R-MI-48 («id minore») | 2026-11-24 (MI53): `merge_branches`/`merge_commit` in `copies.rs` (ordine dei genitori per id di macchina, date del genitore più recente, messaggio fisso), stato `merged`; «Risolvi» in `CopyDivergenceStrip.svelte` con il task di `copyConflictTask.ts` | 2026-11-24: test Rust (stesso hash costruito da due repository, conflitto che non tocca nulla, unione di codice, solo diario, cartella occupata); scenario reale da provare |
| R-MI-62 | 3 | Attivo, approvato il 2026-11-24 (F32); precisa R-MI-14 e R-MI-25 | 2026-11-24 (MI54): `machineSwitch.ts` (decisione pura), `sessionMove.ts` (chat vuota subito, allineamento nelle due direzioni con attesa della guardia, prenotazione a fine turno con «Annulla», motivo preciso), indicatore e `Ctrl+Alt+↑/↓` sulla stessa regola | 2026-11-24: 19 test in `test/machine-switch.test.ts`; scenario reale da provare |
| R-MI-63 | 2 | Attivo, approvato il 2026-11-24 (F32); cambia R-MI-28 («offre») | 2026-11-24 (MI54): `copyMove.ts` senza domande, avviso «Portate N modifiche» con «Annulla» per 30 s; nessun trasferimento con lavoro, domande o file non salvati nelle due cartelle | Scenario reale da provare |
| R-MI-64 | 1 | Attivo, approvato il 2026-11-24 (F32); cambia R-MI-38 («nessuna macchina si aggiorna da sola») | 2026-11-24 (MI55): `compareStudioVersions`/`peerBehind`/`shouldRequestAutoUpdate` in `peerUpdateRules.ts`, richiesta automatica una volta per (macchina, versione) solo verso macchine più vecchie dello stesso canale, mai da build di sviluppo; righe per macchina in `StudioUpdateModal.svelte`; avviso solo per base incompatibile | 2026-11-24: `test/peer-update.test.ts`; scenario reale da provare |
| R-MI-65 | 2 | Attivo, approvato il 2026-11-24 (F32) | 2026-11-24 (MI51): `GitPanel.svelte` legge origin prima del push e, se manca qualcosa, propone «Scarica e pubblica» (`sync`) | Scenario reale da provare |
| R-MI-66 | 1 | Attivo, segnalato il 2026-11-24 (F32); precisa R-MI-34 | Causa verificata (partizioni `cdhash:` dell'elemento del portachiavi); la correzione richiede la firma con un'identità Apple con Team ID e l'aggiornamento dei secret di GitHub (MI56) | — |
| R-MI-67 | 1 | Attivo, approvato il 2026-11-26 (F33) | 2026-11-26: `get_omp_version` letto su ogni macchina in linea e compatibile al rientro, a ogni cambio di versione di Studio o di omp e ogni 10 minuti (`ompPeerUpdate.svelte.ts`) | 2026-11-26: `test/omp-peer-update.test.ts`; scenario con due macchine da provare |
| R-MI-68 | 1 | Sostituito il 2026-12-23 da AGG-007 (`aggiornamenti.md`), rimozione della domanda confermata; approvato il 2026-11-26 (F33) | 2026-11-26: `ompAlignment` in `peerUpdateRules.ts`, una domanda per (macchina, versione di là, versione di qui) in `OmpPeerUpdateDialog.svelte` | 2026-11-26: `test/omp-peer-update.test.ts`; scenario con due macchine da provare |
| R-MI-69 | 1 | Attivo, approvato il 2026-11-26 (F33); precisa R-MI-06 | 2026-11-26: `omp_update_remote_start`/`_status`/`_report` in `omp_ops.rs`, aggiornamento e riavvio quando la macchina è libera in `ompPeerUpdate.svelte.ts` | Scenario con due macchine da provare |
| R-MI-70 | 1 | Attivo, approvato il 2026-11-26 (F33) | 2026-11-26: comando `studio_restart` (`AppHandle::request_restart`, uscita autorizzata come per R-MI-38) al posto del ricaricamento dell'interfaccia | Riavvio reale da provare nell'app installata |
| R-MI-71 | 2 | Attivo, approvato il 2026-11-28 (F34); precisa R-MI-27 e R-MI-47 | 2026-11-28: `pull_with_snapshot` in `github/sync.rs` per pull, «Sincronizza» e «Aggiorna» (istantanea di R-MI-47 al posto di `--autostash`, conflitti letti prima dell'abort, ripristino esatto di file e ramo su ogni uscita), serializzati dalla `SyncGuard` delle copie; `restore_local_snapshot` in `copies.rs` riporta anche il ramo | 2026-11-28: test Rust `github::sync` (riga locale e commit in arrivo sulla stessa riga: repository identico, stash vuoto); prova con due macchine reali da fare |
| R-MI-72 | 2 | Attivo, approvato il 2026-11-28 (F34); estende R-MI-59 | 2026-11-28: `UNION_ATTRIBUTES` (`docs/diario/**`, `CHANGELOG*.md`, `docs/progetto/*.md`) in `<git-common-dir>/info/attributes` da `ensure_journal_union` (anche in pull e `fetch-background`); `is_growing_file` per il motivo `journal` | 2026-11-28: test Rust `github::copies` (due righe in `[Unreleased]` unite, unione di codice non classificata come diario) |
| R-MI-73 | 2 | Attivo, approvato il 2026-11-28 (F34); precisa R-MI-46 e R-MI-60 | 2026-11-28: `github/turn_commit.rs` (`git_turn_snapshot`, `git_turn_commit`, sulla `SyncGuard` delle copie, `commit --only` dei soli file cambiati nel turno), `stores/turnCommit.ts` + `turnCommitLive.ts` (baseline ad `agent_start`, commit a fine turno normale o Stop, nome del dispositivo e titolo della chat, sincronizzazione immediata delle copie), aggancio in `session.svelte.ts` | 2026-11-28: test Rust `github::turn_commit` (sporco prima e non toccato resta fuori, rinomina, ignorati, unione in corso, repository nudo), `test/turn-commit.test.ts`; scenario reale da provare |
| R-MI-74 | 2 | Attivo, approvato il 2026-11-28 (F34); estende «Risolvi» di R-MI-61 | 2026-11-28: comando instradato `copy_commit_pending`; `stores/copyAlign.svelte.ts` + `copyAlignLive.svelte.ts` (fasi, copie occupate o spente nominate e attese), compito dell'agente in `copyConflictTask.ts`, pulsante «Allinea tutto» in `CopyDivergenceStrip.svelte` | 2026-11-28: `test/copy-align.test.ts`; scenario con due macchine da provare |
| R-MI-75 | 2 | Attivo, approvato il 2026-12-02 (F35) | Piano 2026-12-02, MI-1 | — |
| R-MI-76 | 2 | Attivo, approvato il 2026-12-02 (F35) | Piano 2026-12-02, MI-2, MI-12 | — |
| R-MI-77 | 2 | Attivo, approvato il 2026-12-02 (F35) | Piano 2026-12-02, MI-4, MI-14 | — |
| R-MI-78 | 2 | Attivo, approvato il 2026-12-02 (F35) | Piano 2026-12-02, MI-5 | — |
| R-MI-79 | 2 | Attivo, approvato il 2026-12-02 (F35) | Piano 2026-12-02, MI-9 | — |
| R-MI-80 | 2 | Attivo, approvato il 2026-12-03 (F36) | 2026-12-03: `savePanelGeometry` in `+page.svelte` scrive le misure su tutte le copie; passando a una copia gemella quella di arrivo prende le misure di quella di partenza prima del disegno | 2026-12-03: `npm run check` 0 errori; prova con due macchine reali da fare |
| R-MI-81 | 2 | Attivo, approvato il 2026-12-03 (F36); aggiornato il 2026-12-30 (velo nella GUI, tavola V4) | 2026-12-03: `machineTransit.ts` (passaggio in corso, fasi, velo tolto quando la scheda chiede), `MachineTransitVeil.svelte` + `machineTransitScene.ts` (scena ASCII su canvas), aperto da `switchCopy` e dallo spostamento prenotato in `runMove`. 2026-12-30: specifica V4 approvata dall'utente (23 righe); velo nel corpo della colonna GUI con vetro leggero (32%, sfocatura 6 px) in `MachineTransitVeil.svelte` e `+page.svelte` (velo dentro `.col-content.fill`, sfocatura di `.conversation-layer`/`.task-overlay` con `:has`), movimento ridotto segue sistema e `data-animations` anche dopo il montaggio | 2026-12-03: banco di prova usa e getta in Vite/WebKit: fasi, velo tolto con la scheda, minimo di 0,9 s e scioglimento, movimento ridotto fermo, ocra scura sul tema chiaro. 2026-12-30: `npm run check -- --threshold error` 0 errori, `npm test -- --file machine-switch.test.ts` 22 superati; smoke Vite/WebKit su rotta temporanea: velo uguale al corpo della colonna, sfocatura 6 px, scena 460 px, attesa, ripresa, uscita, minimo 0,9 s, colonna 340 px senza sbordare, movimento ridotto 160 ms; prova con due macchine reali da fare. 2026-12-30: anteprima V4 e opzioni verificate con `try_board`; specifica approvata e implementata, prova tra due macchine reali da fare |
| R-MI-82 | 2 | Attivo, approvato il 2026-12-03 (F37) | 2026-12-03 TM-1: righe `link` in `perf-trace.log` dal chiamante (`Runtime::invoke`, `call_peer*`, apertura stream) e dall'host (attesa del posto ed esecuzione separate, azioni host col `command.kind`); lato web `perfSpan('link', …)` in `ipc.invoke` | 2026-12-03: test Rust del formato in `link::`; righe reali su due macchine da vedere |
| R-MI-83 | 2 | Attivo, approvato il 2026-12-03 (F37); D-TM1 | 2026-12-03 TM-2: intestazione `x-studio-deadline-ms: 15000` per i comandi `read`, codice `link_not_responding` tradotto con la macchina; l'host rispetta la stessa scadenza e libera il posto; azioni lunghe «ancora in corso» dopo 5 s nel chip | 2026-12-03: `cargo test link::` 78 superati (scadenza e posto liberato), `test/pending-calls.test.ts`; scenario col PC sospeso da fare |
| R-MI-84 | 2 | Attivo, approvato il 2026-12-03 (F37); D-TM3 | 2026-12-03 TM-3: `pendingCalls.svelte.ts` attorno a ogni chiamata instradata; punto pulsante nel chip «Macchine» dopo 400 ms e riga per macchina nel popover. 2026-12-28: scritture e letture interne del registro fuori dal tracciamento di chi chiama | 2026-12-03: `test/pending-calls.test.ts` (soglia, fondo escluso, errore, più vecchia); verifica visiva nell'app da fare. 2026-12-28: regressione del 2026-12-24 (pagina «500» tornando su un progetto remoto con file aperti) riprodotta e corretta in `test/pending-calls-effect.test.ts`; scenario nell'app da rifare |
| R-MI-85 | 2 | Attivo, approvato il 2026-12-03 (F37); precisa R-MI-62, R-MI-63, R-MI-81 | 2026-12-03 TM-4: `enterCopy` su `switchCopy` per «Nuove chat su», scheda di corsia sull'altra copia e «Già aperto»; ripresa dallo storico con passaggio istantaneo (modifiche portate, chat corrente non spostata), velo con fasi e riga dello storico in attesa | 2026-12-03: `test/machine-switch.test.ts` (`copySwitchPlan`), `session-move-safety` verdi; scenario a due macchine da fare |
| R-MI-86 | 2 | Attivo, approvato il 2026-12-03 (F37); D-TM2 | 2026-12-03 TM-5: pillola «Apro la sessione su ‹macchina›» in `Chat.svelte` dopo 250 ms, secondi dopo 3, spenta sotto il velo | 2026-12-03: `npm run check`; resa nell'app da vedere (Vite senza backend non apre sessioni) |
| R-MI-87 | 2 | Attivo, approvato il 2026-12-03 (F37); D-TM4 | 2026-12-03 TM-6: istantanea in memoria del pannello Git e «in lettura» (`gitPanelSnapshot.ts`), elenco modelli chiesto a sessione pronta con righe di caricamento, righe per macchina nel selettore, striscia delle copie in «controllo» dal primo fotogramma | 2026-12-03: `test/tm-git-panel-snapshot.test.ts`; resa nell'app da vedere |
| R-MI-88 | 2 | Attivo, approvato il 2026-12-03 (F37); estende R-MI-76 | 2026-12-03 TM-7…TM-10: avvio task con «Avvio su ‹macchina›…» e doppio clic ignorato (`taskStartPending.svelte.ts`), controllo dell'origine solo sulla copia che esegue; «Apri su ‹macchina›» con riga in attesa; chiusura remota ottimistica; file provvisori (`fileTreeProvisional.ts`), branch, Push con fase, scheda in salvataggio; corsie con scheda in creazione; conferme remote, aggiornamenti e Dispositivi con stato in corso e ripristino (`utils/optimistic.ts`) | 2026-12-03: `copy-task-start`, `tm-file-tree-provisional`, `tm-device-actions`, `remote-confirmations`, `peer-update`, `omp-peer-update` verdi; scenari a due macchine da fare |
| R-MI-89 | 2 | Attivo, approvato il 2026-12-03 (F37) | 2026-12-03 TM-11, TM-13: posti separati sull'host per gesti (8) e fondo (4) scelti da `x-studio-priority`; `copy_sync_heads`, quota e upstream periodico dichiarati di fondo e sospesi mentre un gesto aspetta; bundle delle copie a pezzi da 4 MB di fondo | 2026-12-03: `cargo test link::` (gesto servito con il fondo pieno), `github::copies` 72 superati; misura con R-MI-82 da fare |
| R-MI-90 | 2 | Attivo, approvato il 2026-12-03 (F37) | 2026-12-03 TM-12: sonda Ping dopo 3 s di gesto senza risposta, connessione chiusa se il Ping non torna in 3 s e nessun byte arriva; `link_reconnect_now` (focus, rete, visibilità) e risveglio riconosciuto dal salto dell'orologio | 2026-12-03: `cargo test link::` (gesto fermo chiuso entro 6 s, fondo mai sondato, salto dell'orologio); prova col PC sospeso da fare |
| R-MI-91 | 2 | Attivo, richiesta del 2026-12-15 | Ripresa automatica della vista all'avvio | 2026-12-15: `test/project-copies.test.ts` supera riepilogo tardivo, precedenza della domanda, sessione disconnessa e turno concluso. Prova GUI Windows–Mac da eseguire: nel browser manca `getCurrentWindow` di Tauri. |
| R-MI-92 | 2 | Attivo, richiesta del 2026-12-15 | Bozza del TaskEditor e scelta modello stabili sotto sync, scritture legate a percorso+id, riletture e coda remota senza perdere lavori nuovi o far risorgere rimossi | 2026-12-15: `test/task-editor-draft.test.ts` (7 casi) e `test/task-editor-sync.test.ts` (8 casi: id uguale su due copie, reload con bozza nuova e modifiche locali, cancellazioni autoritative, specchio host) verdi con `tasks-store`, `queue-replication` e `remote-queue`; `npm run check` 0 errori; fixture WebKit del TaskEditor chiuso su replica con un clic Sync restato aperto. Prova GUI con due macchine da fare |
| R-MI-93 | 2 | Attivo, approvato il 2026-12-18 (F38); modifica R-MI-22 | `copyStripVisible` in `projectCopies.ts` + `initialSyncPendingFor` in `copySync.svelte.ts`; `CopyDivergenceStrip.svelte` usa `newSession` da `Chat.svelte`; D026 wrap delle azioni; D049 ingresso `trayFold` e geometria dai token | 2026-12-18: casi R-MI-93 in `test/project-copies.test.ts`; prova con due macchine reali da fare |
| R-MI-94 | 2 | Attivo, approvato il 2026-12-21 (S69) | Una sola esecuzione per progetto e ramo | Esclusione tra copie da verificare |
| R-MI-95 | 2 | Attivo, scelta del 2026-12-21 (S70) | Ricevute degli invii in chat sulla macchina di esecuzione | Da implementare e provare |
| R-MI-96 | 2 | Attivo, 2026-12-21 (S71) | Vista locale fissa e provenienza | Da verificare |
| R-MI-97 | 2 | Attivo, 2026-12-21 (S72) | Confronto delle copie su disco | Da verificare |
| R-MI-98 | 2 | Attivo, 2026-12-21 (S72) | Vassoio temporaneo tra macchine | Da verificare |
| R-MI-99 | 2 | Attivo, 2026-12-21 (S74) | Compatibilità e diagnosi locale | Da verificare |
| R-MI-100 | 2 | Attivo, 2026-12-21 (S75) | Ricollegamento reversibile | Da verificare |
| R-MI-101 | 3 | Attivo, chiesto il 2026-12-30 (F42); precisa R-MI-62 | 2026-12-30: `interruptAndMove` in `sessionMove.ts`, scelta in `MovePanel.svelte`, ripresa in `resumeTransferredChat` | 2026-12-30: `test/session-move-safety.test.ts`; scenario reale a due macchine da provare |

Nei testi che seguono **W** è la macchina da cui si guarda (nello scenario il PC Windows) e **M** quella che possiede il progetto (il Mac).

## R-MI-01 — Abbinamento con una chiave, senza account

**Fonti:** F4.
**Stato:** sostituito il 2026-11-16 da R-MI-16 (F15): il punto d'incontro è un relay ospitato dall'utente, non un servizio di terzi senza installazione.

Due istanze di Studio si abbinano una volta sola scambiandosi una chiave (codice o QR mostrato da una e inserito nell'altra). Non servono account, registrazioni né un server ospitato dall'utente. Dopo l'abbinamento le due istanze si riconoscono da sole a ogni avvio.

**Accettazione:** su due installazioni mai collegate, generare il codice su M, inserirlo su W: M compare fra le macchine di W senza creare account; dopo il riavvio di entrambe il collegamento torna da solo.
**Errore da evitare:** richiedere un accesso, un indirizzo da configurare o un relay da installare.

## R-MI-02 — Collegamento diretto, in rete locale e fra reti diverse

**Fonti:** F4, F8.
**Stato:** sostituito il 2026-11-16 da R-MI-17 (F15): stesso comportamento, con il relay proprio come unico ripiego e la verifica dei certificati di sistema.

Sulla stessa rete le due istanze si collegano senza passare da Internet. Fra reti diverse un punto d'incontro le presenta, poi i dati passano diretti; se i router non lo permettono, i dati passano da un relay che vede solo pacchetti cifrati. Il contenuto è sempre cifrato da capo a capo con le chiavi dell'abbinamento. Quando sono disponibili più vie si usa la più diretta e si torna a quella appena risponde. L'indirizzo del punto d'incontro è configurabile.

**Accettazione:** (a) stessa rete con Internet scollegato: il progetto remoto resta utilizzabile; (b) W su rete mobile e M a casa: collegamento stabilito e Studio indica se la via è diretta o di ripiego; (c) tornando sulla stessa rete il collegamento passa alla via locale senza interrompere la sessione.
**Errore da evitare:** far passare stabilmente i dati da un server quando la via diretta esiste; contenuti leggibili dal punto d'incontro.

## R-MI-03 — Progetti remoti in barra, con il badge della macchina

**Fonti:** F1, F3.

I progetti aperti su M si possono aprire nella barra dei progetti di W, accanto a quelli locali, con le stesse tessere e gli stessi segni di stato. L'unica differenza visibile è un badge con la macchina su cui il progetto gira.

**Accettazione:** con due progetti locali e due aperti su M, la barra di W ne mostra quattro; quelli di M portano il badge; lo stato (al lavoro, domanda in attesa, fermo) corrisponde a quello che si vede su M.
**Forma del badge:** precisata il 2026-11-17 da R-MI-19 (F21): un glifo senza testo al posto del badge con il nome.
**Errore da evitare:** una finestra o una vista separata per le macchine remote; differenze di aspetto oltre al badge.

## R-MI-04 — Elenco completo dei progetti dell'altra macchina

**Fonti:** F2.

La finestra per aprire un progetto mostra anche i progetti di M, compresi quelli che su M non sono aperti come schede, distinti per macchina. Aprirne uno da W lo apre anche su M, perché è la macchina che lo fa girare.

**Accettazione:** un progetto noto a M ma chiuso lì compare nell'elenco di W e si apre con la sessione e lo storico corretti.

## R-MI-05 — Creare un progetto scegliendo la macchina

**Fonti:** F2.

Alla creazione o all'aggiunta di un progetto si sceglie su quale macchina vive. Per M la cartella si sceglie navigando il disco di M da W.

**Accettazione:** da W, creare un progetto su M in una cartella scelta navigando il disco di M: il progetto esiste su M e compare in barra su W con il badge.
**Errore da evitare:** aprire il dialogo cartelle di Windows per un progetto che vive sul Mac.

## R-MI-06 — Parità di funzioni

**Fonti:** F3.

Su un progetto remoto funzionano tutte le funzioni di progetto di Studio, con lo stesso aspetto e lo stesso comportamento: chat GUI e terminale sulla stessa sessione, albero dei file ed editor, Git, corsie e worktree, coda dei task con avvio e programmazione, domande e conferme, storico delle sessioni, diario e documenti di progetto, Laboratorio, anteprime e diagrammi, quote dei provider di M, impostazioni di omp di M (modelli, ruoli). Gli aggiornamenti di omp e di Studio di M devono essere comandabili da W (F16).

Restano della macchina da cui si guarda, per loro natura: finestra, tema e preferenze dell'interfaccia, Companion e presenza sul desktop, notifiche. Eccezioni approvate il 2026-11-16 (F16): «Apri nell'editor esterno» e «Mostra nella cartella» non disponibili sui progetti remoti; Browser Studio dal vivo escluso dalla parità remota. Nessun'altra eccezione è approvata: prima del rilascio ogni ulteriore esclusione richiede una conferma dedicata.
**Eccezione approvata il 2026-12-02 (F35, decisione D-C4 di `docs/PLAN.md`):** le bozze libere del Laboratorio (prototipi senza progetto) restano della macchina su cui sono nate e non compaiono nel selettore delle altre macchine; il Laboratorio dentro un progetto resta in parità. Le automazioni seguono invece la macchina del progetto (D-C3).

**Accettazione:** per ogni voce dell'elenco, eseguire su un progetto remoto lo stesso gesto che si fa in locale e ottenere lo stesso risultato; l'elenco delle eccezioni approvate coincide con ciò che l'app non offre da remoto.
**Errore da evitare:** una funzione che da remoto manca, è disattivata o si comporta diversamente senza essere fra le eccezioni approvate.
**Verifica 2026-11-17 (controllo del codice, nessuna prova con due macchine):** letti tutti i punti che chiamano i 162 comandi instradabili. Ora vanno alla macchina del progetto: ruoli e catalogo dei modelli della sessione (composer, `/role`, piano, prewalk, ripiego, Studio Remote), allegati, menzioni `@file`, contesto automatico del prompt, anteprime immagini/PDF, Regole, Diario, statistiche git, branch e checkout. Il pin della credenziale si legge sulla macchina della sessione. Restano aperti: **quote di M** (l'istantanea delle quote è ancora quella di questa macchina; è giusta solo se le due macchine usano lo stesso account) e **corsie e worktree** su un progetto remoto (creazione, integrazione, rimozione e `lanes_store` girano sul disco locale, senza un modello per stabilire a chi appartiene la corsia). Altri comandi locali usati con percorsi di progetto e non ancora instradati: `LaneReviewModal`, `laneLanding`, `laneLifecycle`, `processSupervisor`, `laneProfile`, `laneNaming`, `suggestions`.
**Aggiornamento 2026-11-17 (scelte dell'utente nel modulo «Corsie su progetto remoto: le gestisce la macchina che possiede il progetto»; «Quote lette dalla macchina del progetto attivo»):** le corsie di un progetto remoto si creano, adottano e archiviano con il comando di host `lane_action` (ambito File e Git) eseguito dalla macchina proprietaria; la finestra che guarda ne legge la proiezione dal riepilogo dell'host (`projectStore.remoteLanes`) e non scrive `lanes.json`. Revisione, integrazione, annullamento e rimozione instradano i comandi git alla macchina del progetto. Le quote si leggono con uno store per macchina (`quotaStoreFor`) seguendo il progetto attivo; `quotaStore` resta quello locale per scheduler e automazioni. Restano locali: elenco dei processi di corsia (`lane_processes_list`) e nome generato della corsia. Verifica: `test/remote-projects.test.ts` (proiezione, corsia scelta mantenuta, macchina irraggiungibile), smoke 1540/1540, `npm run check` 0 errori, `cargo check` verde; prova con due macchine reali da fare.

## R-MI-07 — Due finestre sullo stesso progetto

**Fonti:** F1 (il Mac è acceso con Studio aperto), F9.

Mentre W guida un progetto, la finestra di M resta aperta e utilizzabile sullo stesso progetto. Entrambe vedono lo stesso stato in tempo reale: messaggi, strumenti, todo, corsie, coda. Una domanda dell'agente compare su entrambe e la prima risposta la chiude ovunque. Ciò che parte da solo (avvio della coda, programmazioni, automazioni, integrazione delle corsie) parte una volta sola.

**Scenario di regressione, 2026-12-15:** «Non deve mai capitare che su un progetto multi-istanza io veda due cose diverse tra due maccchine entrambe online». Windows guarda già la corsia `main` del Mac ma mostra «La sessione omp è terminata». Se il Mac conferma un processo vivo sulla stessa corsia, Windows deve riagganciarsi e ricostruire la chat senza inviare un prompt né creare un secondo processo.

**Verifica 2026-12-15:** superata la regressione in `test/agent-session-recovery.test.ts` (uscita, conferma tardiva, storico e turno attivo senza nuovo prompt). Superato `rpc::tests::riaggancio_remoto_rifiuta_id_scaduto_o_di_altra_corsia_e_ripete_ready` (identità, ripresa e messaggi successivi). Resta da verificare sulle due finestre native Windows e macOS aggiornate.

F16 precisa che «Nuova chat» e la ripresa dallo storico su una finestra portano anche l'altra sulla stessa conversazione della corsia. La macchina M resta l'unica autorità delle esecuzioni automatiche: W non avvia una seconda coda, programmazione o automazione.

**Accettazione:** con il progetto aperto su entrambe, un prompt inviato da W compare su M mentre arriva la risposta; una domanda risposta da M sparisce da W; un task in coda con avvio automatico parte una volta e crea un solo worktree.
**Errore da evitare:** doppie esecuzioni; una finestra che resta indietro o mostra uno stato diverso; dover chiudere il progetto su M per usarlo da W.

## R-MI-08 — File e percorsi fra sistemi diversi

**Fonti:** F3, F9.

I percorsi di un progetto remoto si mostrano e si usano secondo il sistema di M, anche quando W ha un sistema diverso. I file trascinati, scelti o incollati su W arrivano a M come contenuto. Le azioni «apri in…» e «mostra nella cartella» o agiscono in modo sensato per chi guarda o sono fra le eccezioni di R-MI-06.

**Accettazione:** da Windows su un progetto del Mac: aprire, modificare e salvare un file in una sottocartella; menzionare un file con `@`; trascinare un'immagine dal desktop di Windows nel composer e vederla usata dall'agente.
**Errore da evitare:** percorsi con i separatori sbagliati; allegati che puntano a un file che su M non esiste.

## R-MI-09 — Sicurezza e controllo dell'accesso

**Fonti:** F9.

La funzione è spenta per default su ogni macchina. Un'istanza abbinata con pieno accesso equivale a una shell sulla macchina: l'abbinamento lo dice chiaramente. Ogni macchina elenca i dispositivi abbinati e li revoca singolarmente; la revoca interrompe subito il collegamento. Mentre un'altra istanza è collegata, la macchina controllata lo mostra, e ogni azione remota entra nel registro attività con il nome del dispositivo. Ambiti confermati da F16: Lettura sempre disponibile; Agenti, File e Git, Terminale inizialmente abilitati, revocabili separatamente per macchina. Gli ambiti non costituiscono una sandbox per i programmi eseguiti da agenti o terminale.

**Accettazione:** revocare W da M mentre W ha un progetto aperto: il progetto diventa non raggiungibile su W e nessun comando successivo viene eseguito; il registro di M riporta le azioni di W.

## R-MI-10 — Versioni diverse di Studio

**Fonti:** F9.

Se le due versioni non sono compatibili le operazioni di progetto non si aprono, e Studio dice quale macchina va aggiornata. Nessun funzionamento parziale. F16 richiede l'aggiornamento di Studio di M comandato da W: i comandi necessari all'aggiornamento restano accessibili anche con versioni diverse, senza riabilitare le operazioni di progetto.

**Accettazione:** con una versione incompatibile su M, W mostra il progetto come non disponibile con l'indicazione «aggiorna Studio su M», senza errori sparsi nelle singole funzioni.

## R-MI-11 — Macchina non raggiungibile

**Fonti:** F11; ripresa automatica proposta dall'agente il 2026-11-12.

Se M si spegne o il collegamento cade, i suoi progetti restano in barra su W come non raggiungibili, con schede e bozze conservate. Al ritorno il collegamento riprende da solo e la sessione si riallinea senza perdere messaggi. Il lavoro dell'agente su M continua anche mentre W è scollegato.

**Accettazione:** interrompere la rete di W durante un turno dell'agente per due minuti: al ritorno la chat su W mostra tutto il turno, senza buchi né duplicati, e la bozza nel composer è intatta.

## R-MI-12 — Lo stesso progetto una volta sola (fase 2)

**Fonti:** F6.

Un progetto presente su entrambe le macchine compare una sola volta. Corsie e worktree, coda dei task e storico delle sessioni delle due copie si vedono insieme, ciascuno con la macchina a cui appartiene.

Modalità decisa (F9, F11): la vista si unisce interrogando entrambe le macchine; ogni corsia e ogni sessione vive su una sola macchina e i dati non si replicano. A macchina spenta la sua parte del progetto si vede come non raggiungibile; resta possibile solo registrare task in coda (R-MI-15).

**Accettazione:** con il progetto presente su W e su M: in barra compare una volta; corsie, coda e storico mostrano le voci di entrambe con la macchina di appartenenza; spegnendo M le sue voci risultano non raggiungibili e quelle di W restano utilizzabili.
**Errore da evitare:** sincronizzazione continua dei file di lavoro fra le due copie (strada scartata, F5).

**Precisazione 2026-12-29:** «Titoli che spariscono e tornano». A parità di testo un titolo valido vince su uno mancante o scaduto, e fra due titoli validi le due copie scelgono lo stesso. Il titolo generato non aggiorna l'istante del testo: una modifica al testo fatta sull'altro computer vince sempre. Un titolo scritto a mano non viene sostituito, nemmeno cambiando il testo.

**Scenario:** il Mac genera il titolo di un task che il PC ha ancora senza; dopo lo scambio entrambi lo mostrano e nessuno dei due riscrive la coda o richiama il modello. Prova automatica: `test/queue-replication.test.ts`, «Titoli dei task fra due copie». **Da fare:** due computer reali, entrambi aggiornati.

## R-MI-13 — Scegliere dove parte un lavoro (fase 2)

**Fonti:** F2, F6.

In un progetto presente su più macchine, all'avvio di una chat, di un task o di una corsia si sceglie la macchina che lo esegue. Una sessione resta sulla macchina in cui è nata, salvo spostamento esplicito (R-MI-14).

**Accettazione:** nel progetto unificato, avviare un task su M e uno su W: ognuno gira sulla macchina scelta e porta il suo badge.

**Precisazione 2026-12-29:** «non riesco a far partire un task in un nuovo ramo […] crea il ramo ma poi lo chiude subito». Causa diversa dalla vista remota: il controllo prima della consegna trattava come blocco la sessione non ancora aperta della corsia appena creata, quindi la chiudeva e cancellava il ramo. Nei log del Mac: da wt-7 a wt-13, chiuse entro due secondi senza avviare omp. Ora la consegna apre la sessione; lavoro in corso, domande e quota restano blocchi. **Da fare:** avvio reale nell'app installata.

## R-MI-14 — Spostare l'esecuzione di un agente (fase 3)

**Fonti:** F7.

Una sessione o una corsia si sposta da una macchina all'altra con un'azione esplicita, a fine turno. Viaggiano lo storico della sessione e lo stato del codice, comprese le modifiche non committate. Non viaggiano shell aperte, job in background e schede del browser: Studio lo dice prima di spostare. Dopo lo spostamento la sessione prosegue sulla nuova macchina e l'origine può spegnersi.

**Precisazioni del 2026-11-21 (F29):** il JSONL non si riscrive; alla ripresa l'agente riceve un messaggio di sistema con la nuova radice del progetto e il sistema operativo («i percorsi sotto X ora sono sotto Y»). Se il modello della sessione non esiste sulla destinazione, Studio lo dice prima di spostare e propone il modello del ruolo predefinito della destinazione; si può annullare. La sessione di partenza resta nello storico in sola lettura, con il badge della macchina e il rimando «continua su M». Lo spostamento si comanda dall'indicatore della macchina sotto il composer e con `Ctrl+Alt+↑/↓` su una sessione ferma, che propone «Continua su M» invece di aprire una sessione vuota; nessun tool per l'agente. Le sessioni di una corsia si spostano anch'esse: branch con R-MI-26, modifiche con R-MI-28, worktree ricreato sulla destinazione.

**Accettazione:** dal PC Windows una sessione ferma con file non tracciati si sposta sul Mac; sul Mac la conversazione riprende con i file presenti e l'agente usa i percorsi del Mac; sul PC la sessione resta leggibile ma non scrivibile; con un modello assente sul Mac la proposta compare prima dello spostamento; la stessa prova vale per una corsia.
**Errore da evitare:** spostamento a metà turno; due macchine che scrivono la stessa sessione.

## R-MI-15 — Registrare task in coda a macchina spenta

**Fonti:** F11, F12.

Quando M non è raggiungibile, da W si possono comunque aggiungere task alla coda di un suo progetto, con testo, immagini, direttive, ruolo e modello. I task restano su W, visibili come «in attesa di M», modificabili ed eliminabili. Al ritorno di M entrano nella sua coda nell'ordine in cui sono stati scritti, una volta sola. Fino a quel momento non partono. Un task con programmazione già scaduta al momento della consegna si salva in coda e non parte da solo (F12).

**Accettazione:** con M spento, registrare da W due task su un suo progetto e modificarne uno; riaccendere M: i due task compaiono nella coda di M nell'ordine giusto, con le modifiche, senza duplicati, e su W non risultano più in attesa.
**Errore da evitare:** task persi o duplicati se il collegamento cade durante la consegna; task che partono su W invece che su M; task con programmazione scaduta che parte appena consegnato.

## R-MI-16 — Abbinamento con una chiave, relay proprio

**Fonti:** F4, F13, F15. Sostituisce R-MI-01.

Due istanze di Studio si abbinano una volta sola scambiandosi una chiave (codice o QR mostrato da una e inserito nell'altra) che porta l'identità della macchina e l'indirizzo del relay. Non servono account. Il relay è un `iroh-relay` ospitato dall'utente, con indirizzo e token configurabili in Studio; Studio non contatta relay o servizi di scoperta di terzi. Dopo l'abbinamento le due istanze si riconoscono da sole a ogni avvio.

**Accettazione:** su due installazioni mai collegate, con lo stesso relay configurato, generare il codice su M e inserirlo su W: M compare fra le macchine di W senza creare account; dopo il riavvio di entrambe il collegamento torna da solo; nessuna connessione verso servizi di n0.
**Errore da evitare:** account, relay pubblici di terzi, indirizzi da configurare oltre al relay.

**Verifiche:**

| Data | Scenario | Esito | Prova |
|---|---|---|---|
| 2026-11-17 | Primo uso reale del pannello su Windows (nightly `1.10.1-nightly.1794865373032`): salvataggio con nome macchina e relay `https://iroh-relay.myapollo.it` | Fallito: «Command link_configure not allowed by ACL». I 14 comandi `link_*` non erano in nessun permesso di `src-tauri/permissions/`; `test/acl-coverage.test.ts` non li vedeva perché scartava le voci con percorso (`link::link_configure`) invece di ridurle all'ultimo segmento, che è il nome usato da Tauri sia nella ACL sia in `invoke` | Segnalazione dell'utente; `generate_handler!` in `lib.rs` (272 voci, 258 controllate prima del fix); manifest ACL generato dopo il fix con i 14 comandi |
| 2026-11-17 | Dopo il fix: `allow-instance-link` in `app-commands.toml`, incluso nel set `studio-app` | Comandi consentiti: 272 su 272; togliendo il permesso ne mancano esattamente 14, tutti `link_*`. `node --test test/acl-coverage.test.ts` verde. `cargo check` verde, manifest ACL generato con i 14 comandi | Sessione corrente; `src-tauri/target/debug/build/omp-studio-app-*/out/acl-manifests.json` |
| 2026-11-17 | Abbinamento reale fra Windows e Mac dopo il token del relay | Riuscito: la macchina compare in elenco. Ma i progetti del Mac aperti da Windows restavano su «Caricamento sessione in corso»; il log del Mac mostrava `avvio di omp fallito rpc=N cwd=\Users\maurizio\...: No such file or directory`, cioè un percorso Windows inviato alla macchina POSIX | `~/Library/Logs/sh.omp.studio/studio.log`; `test/remote-projects.test.ts`, `test/paths.test.ts` |
| 2026-11-17 | Causa del percorso corrotto e correzione | `syncRemoteProjects` normalizzava i percorsi dello snapshot con `isWindows` di **chi guarda**: da Windows il percorso del Mac diventava `\Users\...`, `cwd` della sessione non esisteva e `attach()` restava bloccato perché `refreshState()` non si completava. Ora `isWindowsPath(snapshot.platform)` dà la semantica della macchina proprietaria; test deterministici sulle due direzioni | `npm test` 1473/1473, `npm run check` 0 errori |
| — | Conferma del fix su due istanze reali | Non ancora eseguita: serve una build con la correzione installata su Windows e Mac | — |

## R-MI-17 — Collegamento diretto quando possibile, altrimenti dal relay proprio

**Fonti:** F8, F13, F15. Sostituisce R-MI-02.

Sulla stessa rete le due istanze si collegano direttamente. Fra reti diverse passano dirette se la rete lo permette, altrimenti attraverso il relay proprio. Il contenuto è sempre cifrato da capo a capo con le chiavi delle istanze: il relay vede solo pacchetti cifrati. Quando sono disponibili più vie si usa la più diretta e si torna a quella appena risponde. Il certificato HTTPS del relay si verifica con l'archivio dei certificati del sistema, come fa il bridge di Studio Remote: le reti aziendali con ispezione HTTPS presentano certificati firmati da una CA presente solo lì. Studio indica se la via è diretta o tramite relay.

**Accettazione:** (a) stessa rete: via diretta; (b) W sulla rete dell'ufficio e M a casa: collegamento via relay; (c) cambiando rete il collegamento passa alla via migliore senza interrompere la sessione.
**Errore da evitare:** dati leggibili dal relay; collegamento che fallisce in una rete aziendale perché il certificato si verifica solo con le radici incorporate.

**Verifiche:**

| Data | Scenario | Esito | Prova |
|---|---|---|---|
| 2026-11-16 | (b) fuori dall'app, `ricerca/link-probe` con iroh 1.4.1: PC Windows in ufficio, Mac a casa, relay `iroh-relay` sul VPS | Riuscito: 531 ms, sempre via relay, ping mediano 87,5 ms, 52 Mbit/s. Con le radici incorporate di iroh falliva; riuscito con `CaTlsConfig::system()` | `docs/PLAN.md`, MI00; diario del 2026-11-16 |
| — | (a), (c) | Non provati: assunti dall'utente (F15) | — |

## R-MI-18 — La macchina controllata mostra il lavoro che arriva da fuori

**Fonti:** F17.

Mentre una finestra guida un progetto da un'altra macchina, la finestra della macchina che possiede il progetto mostra la stessa attività: la corsia non è «ferma» se l'agente sta lavorando per la sessione aperta dall'altra parte. Lo stesso vale per le altre finestre collegate. Senza questo, chi sta davanti al Mac può avviare un secondo lavoro in Principale mentre l'agente è già occupato, e la coda automatica può partire sopra un turno in corso.

**Accettazione:** con il progetto aperto su M e una chat avviata da W, la finestra di M mostra la corsia al lavoro (e poi la risposta), senza doverla ricaricare. Se su M si prova ad avviare un secondo lavoro nella stessa corsia, lo stato lo impedisce come farebbe per un lavoro locale.
**Errore da evitare:** mostrare «fermo» mentre un agente lavora; permettere due lavori nella stessa corsia perché una finestra non sa del primo.

**Precisazione 2026-11-23:** «quando ho aperto un progetto e provo a far partire un task dalla coda anche se il progetto in realtà è in attesa mi dice che è in esecuzione». L'avvio esplicito non scambia una vista remota inattiva per lavoro in corso; un run effettivo resta protetto. L'auto-avvio conserva la riserva della vista remota. *(Quest'ultima frase è sostituita dalla precisazione del 2026-12-29.)*

**Precisazione 2026-12-29:** «Una vista remota ferma non deve più bloccare la coda, nemmeno se l'altro computer si ricollega a ogni nuova chat». La corsia resta impegnata se da lì l'agente lavora, se una domanda aspetta risposta, se un messaggio è appena partito (fino all'inizio del turno, al massimo 30 secondi) e per 5 secondi dopo la fine di un turno. Chi si aggancia a metà turno trova lo stato vero del processo. Con l'auto-avvio acceso il motivo dell'attesa si legge nel cassetto della coda, nel pannello Agente e nel popover del progetto, sul computer che possiede la coda.

**Scenario:** il PC tiene aperta la chat di main del Mac, ferma, con altri rami aperti a mano sul Mac: il primo task parte su main. Se dal PC si manda un messaggio, la coda aspetta fino a dopo la fine del turno. Prova automatica: `test/lane-activity.test.ts`, `test/lanes-dispatch.test.ts`, test Rust di `link::activity`. **Da fare:** due computer reali.

**Diagnosi (2026-11-17, per lettura del codice).** `laneOrchestrator.laneAgentState` (`src/lib/lanes/laneOrchestrator.svelte.ts:275`) ricava lo stato da `sessionRegistry.getLaneSession(project.id, laneId)` del **frontend della finestra**. Le corsie pubblicate nello snapshot (`src/lib/remote/projection.svelte.ts:91`, `agentState: l.agentState`) e quelle mostrate dalla tessera vengono quindi dallo stato noto a quella finestra: la sessione aperta dalla macchina collegata vive nel processo del backend dell'host, non in `sessionRegistry` della finestra locale, che continua a riportare `unknown`/`idle`. Serve che le sessioni aperte tramite `link_open_rpc` risultino nel registro locale (o che lo stato delle corsie sia composto anche dal backend) prima che la finestra calcoli `laneAgentState`.

**Verifiche:**

| Data | Scenario | Esito | Prova |
|---|---|---|---|
| 2026-11-17 | Progetto del Mac aperto dal PC, chat avviata dal PC, finestra del Mac osservata | Fallito: la finestra del Mac mostra il progetto fermo mentre l'agente risponde al PC | Segnalazione dell'utente (F17); causa individuata per lettura del codice |
| 2026-11-17 | Correzione: il backend link conta le superfici remote per corsia e riconosce i confini del run dai frame che già trasporta (`agent_start` apre, `agent_end` terminale o `session_settled` chiude, `studio_exit` libera); il riepilogo arriva alla finestra con `link:activity` e una revisione che scarta i pacchetti vecchi | Verde: 6 test Rust sul tracker (conto delle superfici, yield non terminale, delta ignorati, processo uscito, corsie distinte) e 9 test TS sul riepilogo (revisione, pacchetti malformati, corsia aperta ma ferma). `cargo test` 529, smoke 1485, clippy `-D warnings` senza avvisi, `npm run check` 0 errori | `src-tauri/src/link/activity.rs`, `src/lib/backend/laneActivity.ts`, `test/lane-activity.test.ts` |
| — | Scenario con due finestre reali: la corsia del Mac deve passare a «al lavoro» mentre il PC scrive | Da fare: richiede una build con la correzione su entrambe | — |

## R-MI-19 — Provenienza sulla tessera con un glifo senza testo

**Fonti:** F21. Precisa la forma del badge di R-MI-03 e il segno delle copie di R-MI-12.

La tessera di un progetto non porta più un riquadro con il nome della macchina: dopo la sigla compare un glifo disegnato per Studio, alto quanto il testo, in `--ink-faint` (`--ink-muted` sulla tessera attiva). Il nome delle macchine si legge al passaggio del mouse, nel pannello del progetto e nell'etichetta accessibile della tessera.

- **Solo su questa macchina:** nessun glifo.
- **Solo su un'altra macchina:** schermo con due onde che partono dall'angolo in alto a destra.
- **Macchina spenta o non raggiungibile:** schermo barrato.
- **Su più macchine:** uno schermo per copia, separati da frecce di andata e ritorno; schermo pieno = copia in uso, contorno = in linea, tratteggio = spenta.
- **Copie divergenti:** fra le copie, al posto delle frecce, il segno ≠ in ambra; solo quella parte è colorata.

Sul tema chiaro l'ambra dei segni grafici è più chiara di `--warn` (`oklch(0.64 0.17 68)` nell'anteprima, almeno 3:1 sul fondo), perché `--warn` chiaro (luminanza 0.42) è tarato per il testo e accanto ai grigi della barra non si riconosce. Il testo in ambra resta `--warn`.

**Accettazione:** con un progetto locale, uno remoto, uno su due macchine, uno con copie divergenti e uno su una macchina spenta, la barra mostra i cinque casi distinti senza testo troncato, sia sul tema scuro sia sul chiaro; il glifo non cambia quando la tessera diventa attiva; un lettore di schermo legge la macchina.
**Precisazione del 2026-11-18 (F24, R-MI-24):** quando la tessera non è in primo piano non rappresenta più sempre l'ultima copia usata, ma prima la copia che aspetta una risposta. Il glifo della copia in uso resta la regola F18.
**Errore da evitare:** riquadri con nomi troncati; un'icona che si legga come «questo computer» o come «copia»; ambra marrone sul tema chiaro.

## R-MI-20 — Nascondere o chiudere un progetto remoto o su più macchine

**Fonti:** F21.

Il pannello del progetto offre due azioni distinte: «Nascondi da questa finestra», che toglie la tessera solo qui e lascia il progetto aperto sulle macchine che lo eseguono (si ritrova nel selettore), e «Chiudi progetto…», che chiede su quali macchine chiuderlo e avvisa del lavoro attivo che verrebbe interrotto.

**Accettazione:** su un progetto presente su due macchine, nascondere dalla finestra di W non chiude nulla su M; chiudere scegliendo solo M lascia la copia di W aperta e la tessera in barra.
**Interfaccia approvata (F23, variante A):** nella pagina principale del pannello, sotto le azioni, «Nascondi da questa finestra» e «Chiudi progetto…». La seconda apre una sottovista con una casella per ogni macchina (tutte spuntate), il glifo della macchina e, per ciascuna, il lavoro che verrebbe interrotto o «Spento: si chiude quando torna in linea»; il pulsante dice su quante macchine chiude. Sui progetti solo di questa macchina resta il solo «Chiudi progetto», come oggi, senza sottovista.
**Precisazione (2026-11-17, confermata dall'utente nel modulo di pubblicazione):** «Nascondi da questa finestra» compare solo quando nessuna copia è su questa macchina. Una copia locale vive nei processi di questa finestra: nasconderla senza chiuderla lascerebbe un agente senza interfaccia. Per toglierla si usa «Chiudi progetto…» spuntando questa macchina; la tessera resta finché il progetto è aperto altrove.
**Errore da evitare:** «Chiudi» che chiude soltanto la copia mostrata e fa ricomparire l'altra come tessera separata (comportamento del 2026-11-17).

## R-MI-21 — Un elenco solo dei progetti di tutte le macchine

**Fonti:** F21. Precisa R-MI-04.

Il selettore dei progetti mostra un elenco unico con i progetti di tutte le macchine abbinate, con le copie dello stesso repository già unite, l'indicazione di dove esiste e dove è aperto ciascuno, e filtri per macchina e per stato.

**Accettazione:** con progetti su W, su M e su entrambe, il selettore li elenca una volta ciascuno; il filtro per M mostra solo quelli presenti su M; un progetto aperto su M ma non in barra su W si apre da qui.
**Interfaccia approvata (F23, variante C):** l'elenco è diviso in tre gruppi con il conteggio: «In questa finestra», «Aperti su altre macchine», «Chiusi». Ogni riga ha sigla, nome e, a destra, un'etichetta per macchina con glifo (R-MI-19) e nome intero: in evidenza dove il progetto è aperto, tratteggiata se la macchina è spenta. Le copie divergenti sono segnalate accanto al nome. Sopra l'elenco, i filtri sono le macchine.

## R-MI-22 — Avviso quando le copie divergono

**Fonti:** F17 («avviso quando divergono»), F21.

Quando le copie dello stesso progetto divergono, Studio lo segnala nel glifo della tessera (R-MI-19), nel pannello del progetto con il dettaglio della differenza, e nella finestra del progetto attivo, dove si lavora.

**Interfaccia approvata (F23, variante B):** una striscia agganciata sopra il composer del progetto attivo, come la riga di attenzione del vassoio (fondo ambra al 15%), con il glifo ≠ di R-MI-19, il riassunto della differenza e due azioni: «Confronta» (apre il confronto in Git) e «Più tardi» (la riduce finché lo stato delle copie non cambia). Il dettaglio resta anche nel pannello del progetto (R-MI-23).

**Regola (F25, 2026-11-18, sostituisce Q5 del 2026-11-17):** il confronto è per branch, fra la stessa branch sulle due copie. Due copie divergono solo se entrambe hanno commit che l'altra non ha (nessun fast-forward possibile) oppure se entrambe hanno modifiche non committate. Una copia soltanto indietro, o con modifiche da una parte sola, **non diverge**: si sincronizza (R-MI-26, R-MI-27). Branch diversi fra le due copie non sono una divergenza. Il lavoro fatto offline o fuori da Studio diverge solo se, al ritorno, ricade in uno dei due casi.

*Regola precedente (Q5, 2026-11-17, sostituita da F25):* divergenza anche per branch diversi e per HEAD diversi sullo stesso branch, perché senza i commit dell'altra macchina non si distingueva «indietro» da «divergente».

**Accettazione:** con commit nuovi su una sola copia la striscia non compare e l'altra copia risulta «da aggiornare» (poi aggiornata, R-MI-27); con commit nuovi su entrambe la striscia compare con il riassunto corretto; «Più tardi» la toglie e torna solo se le copie cambiano; quando le copie tornano allineate sparisce; con modifiche non committate su una sola copia non compare; due copie su branch diversi non la fanno comparire.

**Regola di visibilità (F38, 2026-12-18, R-MI-93):** la striscia non compare mai durante la finestra iniziale in cui il sync automatico è in corso o pendente, né mentre una sessione (su qualunque copia) è al lavoro o aspetta una risposta: in quei momenti le modifiche in corso sono attese. Compare a sessioni ferme per una divergenza reale che il sync non risolve da solo (commit propri su entrambe, conflitto, maiuscole, copie in attesa), e per le sole modifiche non committate lasciate da una sessione finita quando una nuova sessione si sta avviando (chat nuova e vuota).

## R-MI-23 — Anteprima e pannello del progetto con la macchina

**Fonti:** F22. Precisa R-MI-03, R-MI-12 e R-MI-13 per il popover del progetto; il disegno è in `proto/multi-istanza-pannello.html` (varianti B e C).

**Anteprima al passaggio del mouse.** Per un progetto che non è solo su questa macchina, la macchina su cui gira sta sopra il nome del progetto, come un'etichetta con il suo glifo (R-MI-19); se è spenta lo dice. In fondo, separata da una linea, «Anche su» con un segno per ogni altra macchina (glifo e nome intero, tratteggiato se spenta). Nessun percorso completo; per i progetti solo locali resta il percorso breve di oggi.

**Pannello (tre puntini o tasto destro).** La pagina principale resta corta: una riga «Macchine» (o «Macchina» con una copia sola) con il glifo del progetto e, sotto, dove partono le nuove chat; porta a una sottovista dedicata, come Coda e Git. La sottovista contiene:

- «Nuove chat e task partono su»: scelta fra le macchine in linea (è la copia in uso, la stessa dell'indicatore sotto il composer, R-MI-13);
- «La coda parte da sola su»: scelta dell'unica macchina con l'auto-avvio (F20);
- «Copie»: una riga per macchina con sistema, corsie e lavoro in corso, e il pulsante per copiare il percorso.

Le macchine spente sono visibili ma non si scelgono. Niente pulsanti generici come «Usa questa copia» e niente percorsi completi nella pagina principale.

**Accettazione:** su un progetto presente su tre macchine con una spenta, l'anteprima mostra prima la macchina in uso e poi le altre due, quella spenta riconoscibile; nella sottovista cambiare «Nuove chat e task partono su» cambia la macchina dell'indicatore sotto il composer e il pieno del glifo in barra; la macchina spenta non è selezionabile in nessuna delle due scelte.

## R-MI-24 — Una tessera, lo stato di tutte le copie

**Fonti:** F24. Precisa R-MI-12 e R-MI-19.

Lo stato della tessera (al lavoro, domanda in attesa, finito) unisce tutte le copie: se l'agente aspetta sul Mac, la tessera lo mostra anche quando rappresenta la copia di Windows. Quando il progetto non è in primo piano, clic, `Ctrl+Tab` e `Ctrl+N` aprono la copia che aspetta una risposta (domanda, conflitto della corsia); se sono più d'una, l'ultima usata; se nessuna aspetta, l'ultima usata come da F18. La macchina proposta per le nuove chat resta l'ultima usata (F18).

**Accettazione:** progetto su Windows e Mac, ultima usata Windows, domanda in attesa sul Mac: la tessera da Windows mostra l'attesa e un clic apre la sessione del Mac.
**Errore da evitare:** la tessera ferma mentre un'altra copia aspetta; aprire una sessione vuota mentre il lavoro è altrove.

## R-MI-25 — Cambiare macchina da tastiera

**Fonti:** F24.

Con in primo piano un progetto presente su più macchine, `Ctrl+Alt+↓` passa alla copia della macchina successiva e `Ctrl+Alt+↑` alla precedente, nell'ordine del pannello «Macchine» (questa macchina, poi le altre per nome). Le macchine spente si saltano. Su un progetto con una sola copia raggiungibile la combinazione non fa nulla.

**Accettazione:** progetto su tre macchine con una spenta: `Ctrl+Alt+↓` alterna le due in linea.

## R-MI-26 — I commit viaggiano fra le copie

**Fonti:** F25. Risolve Q6.

Ogni macchina tiene aggiornata la propria copia leggendo i commit delle copie gemelle in linea, direttamente sul collegamento di Studio: niente push su GitHub, funziona anche senza `origin`. Ogni macchina scrive solo sul proprio repository: dall'altra legge soltanto. I commit ricevuti stanno in riferimenti propri di Studio (per macchina e per branch), separati dai branch di lavoro, così ogni macchina sa da sola se è allineata, indietro, avanti o divergente rispetto all'altra. Se `origin` c'è, lo si legge come oggi. Studio non fa mai push da solo.

**Accettazione:** due copie dello stesso repository senza `origin`; un commit sul Mac compare, entro il successivo aggiornamento dello stato, fra i riferimenti della copia di Windows, che risulta «indietro di 1»; nessun push su GitHub; con il permesso di sola lettura la lettura dei commit funziona e nessun file dell'altra macchina cambia.
**Errore da evitare:** scrivere sul repository dell'altra macchina; commit di lavoro pubblicati su GitHub senza una scelta dell'utente.

## R-MI-27 — La copia indietro si aggiorna da sola

**Fonti:** F25.

Una branch che sulla copia locale è soltanto indietro avanza con un fast-forward. Se la branch è in uso nella cartella del progetto o in una corsia, l'avanzamento avviene solo se quella cartella non ha modifiche non committate, l'editor non ha file non salvati e nessun agente o terminale sta lavorando lì; altrimenti la tessera la segna «da aggiornare» e l'aggiornamento parte appena la cartella si libera. Mai merge, rebase o reset automatici.

**Accettazione:** commit sul Mac, copia di Windows ferma e pulita: Windows avanza da sola e l'editor ricarica i file aperti; con un agente al lavoro su Windows resta «da aggiornare» e avanza a turno finito; con commit su entrambe nessun avanzamento e compare l'avviso di R-MI-22.
**Errore da evitare:** toccare la cartella mentre un agente scrive; perdere modifiche non salvate.
**Precisazioni del 2026-11-23 (F31):** i file sporchi che i commit in arrivo non toccano non bloccano più l'avanzamento (R-MI-47); il solo diario si unisce in automatico anche su branch divergenti (R-MI-48). Restano vietati merge, rebase e reset automatici su qualunque altro file.
**Precisazioni del 2026-11-24 (F32):** anche la upstream di `origin` avanza così (R-MI-58); una divergenza senza conflitti si unisce da sola (R-MI-61); «occupata» vale solo per il lavoro vero in quella cartella (R-MI-57). Restano vietati rebase e reset automatici e ogni unione che git non risolve da solo.

## R-MI-28 — Portare le modifiche non committate cambiando macchina

**Fonti:** F25. Precisa R-MI-13 e R-MI-25; anticipa una parte di R-MI-14.

Le modifiche non committate restano sulla loro macchina. Cambiando macchina (indicatore sotto il composer, `Ctrl+Alt+↑/↓`) quando la copia di partenza ne ha, Studio offre «Porta qui le modifiche». La copia di arrivo prima si allinea ai commit (R-MI-27), poi riceve un'istantanea delle modifiche, file nuovi compresi, e la applica. La copia di partenza torna pulita solo dopo la conferma dell'arrivo, e l'istantanea resta recuperabile su entrambe. Serve che nessun agente lavori su nessuna delle due copie. La sessione della chat non si sposta: resta R-MI-14.

**Accettazione:** modifiche non committate sul Mac, passaggio a Windows con «Porta qui le modifiche»: su Windows compaiono gli stessi file modificati, nuovi e cancellati, e il Mac torna pulito; se l'applicazione fallisce a metà, il Mac non perde nulla.
**Errore da evitare:** modifiche sincronizzate in automatico (resta scartata la sincronizzazione continua dei file); pulire la copia di partenza prima della conferma.
**Precisazione del 2026-11-24 (F32):** Studio non offre più: le modifiche seguono il cambio di macchina da sole, con «Annulla» (R-MI-63).

## R-MI-29 — Macchine non più raggiungibili e reinstallate

**Fonti:** F26.

Ogni macchina abbinata porta l'istante dell'ultimo contatto, conservato fra i riavvii e mostrato nelle Impostazioni («vista l'ultima volta …»); oltre 30 giorni senza contatto la riga è evidenziata. Quando una macchina si abbina con lo stesso nome di una già abbinata e mai più vista dopo il cambio di chiave (reinstallazione), Studio propone di sostituire la vecchia. Nessuna revoca o cancellazione automatica.

**Accettazione:** reinstallare Studio sul Mac e riabbinarlo dal PC: il PC propone di sostituire il vecchio «MacBook» e, accettando, ne resta uno solo; una macchina mai vista da oltre 30 giorni è evidenziata ma non sparisce.

## R-MI-30 — Relay irraggiungibile o macchina spenta

**Fonti:** F26. Precisa R-MI-17.

Studio distingue «la macchina non risponde» da «il relay non è raggiungibile da qui»: verifica da sé il relay configurato e lo dice nelle Impostazioni e nell'etichetta della macchina spenta.

**Accettazione:** con il relay spento, le macchine non raggiungibili risultano «relay non raggiungibile» e non «spenta»; con il relay acceso e il Mac spento risulta «non raggiungibile».

## R-MI-31 — Una notifica sola, sulla macchina usata per ultima

**Fonti:** F26.

Un evento di un progetto (agente che finisce, domanda, errore) notifica e fa lampeggiare l'icona dell'app solo sulla macchina con l'input dell'utente più recente fra quelle in linea. Il confronto usa da quanti secondi ogni macchina è inattiva, misurato sul posto, non orari di macchine diverse. Se tutte le macchine sono inattive da più di 10 minuti notificano tutte.

**Precisazione (2026-11-20, implementazione):** il Companion non emette suoni; il suo elenco di richieste e il numero sul badge dell'icona restano su tutte le macchine, perché descrivono lo stato e non sono avvisi. Se l'altra macchina non risponde entro 1,5 s si notifica comunque: un avviso doppio è meglio di uno perso.

**Accettazione:** con l'utente al PC e un agente del Mac che finisce, la notifica compare solo sul PC; allontanandosi da entrambe per oltre 10 minuti compare su tutte e due.

## R-MI-32 — Identità del progetto: rinomina e fork senza origin

**Fonti:** F26. Precisa R-MI-12.

Se una copia ha l'`origin` col nome vecchio di un repository rinominato su GitHub, Studio lo riconosce e propone di aggiornare l'indirizzo, così le copie tornano unite. Due copie senza `origin` con lo stesso primo commit non si uniscono da sole: Studio chiede «È lo stesso progetto?» e ricorda la risposta.

**Accettazione:** rinominare il repository su GitHub con le due copie collegate: compare la proposta e, accettandola, la tessera torna una; due fork locali senza origin compaiono separati finché l'utente non conferma.

## R-MI-33 — Trasferimenti grandi fra le copie

**Fonti:** F26. Precisa R-MI-26 e R-MI-28.

I commit e le istantanee viaggiano a pezzi, senza il tetto di 60 MB di una sola risposta. «Porta qui le modifiche» indica prima quanto pesa lo spostamento. Un disco pieno produce un messaggio chiaro, non l'errore di git.

**Accettazione:** un commit con un file da 200 MB arriva sull'altra copia; la domanda di «Porta qui le modifiche» mostra la dimensione.

## R-MI-34 — Chiave della macchina protetta e revoca propagata

**Fonti:** F26. Precisa R-MI-09.

La chiave segreta della macchina vive nel portachiavi del sistema (Keychain su macOS, archivio credenziali su Windows), non in chiaro nel file di configurazione; una chiave già salvata in chiaro si sposta al primo avvio. Revocando una macchina si può chiedere di revocarla anche su tutte le altre macchine abbinate in linea.

**Accettazione:** dopo l'avvio il file di configurazione non contiene la chiave; con tre macchine, revocare il portatile dal Mac con «anche sulle altre» lo revoca anche sulla terza.

## R-MI-35 — Branch che differiscono solo per maiuscole

**Fonti:** F26. Precisa R-MI-22 e R-MI-26.

Branch delle copie che differiscono solo per maiuscole (`Feature` e `feature`) collidono sui filesystem di macOS e Windows: Studio non le sincronizza e le segnala come divergenza, con il nome delle due branch.

**Accettazione:** con `Feature` sul Mac e `feature` sul PC compare la striscia di divergenza che le nomina, e nessuna delle due viene sovrascritta.

## R-MI-36 — Esegui su macchina

**Fonti:** F27. Usa R-MI-09 (ambito Terminale) e R-MI-33 (trasferimento a pezzi).

Uno script avviato da Studio (attraverso il bridge locale che Studio passa ad agenti e terminali) o un agente (tool `macchina_esegui`, `macchina_stato`, `macchina_risultato`) lancia un comando su un'altra macchina abbinata. Il comando gira in una cartella di lavoro dedicata al progetto su quella macchina, spostata al commit richiesto: la copia dove lavorano l'utente o gli agenti non viene toccata. La cartella è una per progetto e viene riusata, con la cache di compilazione, così i job successivi partono caldi. Chi lancia riceve il log in diretta, il codice d'uscita e gli artefatti che ha dichiarato (percorsi o glob relativi alla cartella del job), trasferiti a pezzi con verifica SHA-256 fino a 2 GiB. Fermare chi ha lanciato ferma il job remoto con tutti i processi figli. Sulla stessa macchina gira un job alla volta per progetto; gli altri attendono in fila. Finché un job è in corso Studio impedisce la sospensione di quella macchina. Basta l'ambito Terminale, senza conferma per singolo comando; sulla macchina che esegue resta visibile cosa gira e chi l'ha chiesto. Fuori da Studio (terminale esterno, senza bridge) la funzione non esiste.

**Accettazione:** dal Mac un agente esegue `npm test` sul PC Windows allo stesso commit, vede il log mentre scorre, riceve il codice d'uscita e un file di rapporto dichiarato; con un'interruzione dal Mac il processo sul PC termina; la cartella di lavoro del progetto sul PC resta com'era.

## R-MI-37 — Build Nightly distribuita su Mac e Windows

**Fonti:** F27, F39. Primo uso di R-MI-36; vale per la Nightly, la stabile resta su `release.yml` in cloud.

`npm run nightly` lanciato dentro Studio usa l'altra macchina collegata: dopo preflight, commit e push sul coordinatore (la macchina da cui si lancia), chiede all'altra di compilare la propria piattaforma allo stesso commit e con lo stesso `build_id`, mentre il coordinatore compila la sua. Il log dell'altra macchina appare nell'output dello script, con il prefisso della macchina, e in un pannello di Studio. A fine build il coordinatore si riprende installer e firme e pubblica tutto da solo: un solo caricamento, un solo `nightly.json` con i checksum di entrambe le piattaforme, un solo spostamento del tag. Linux si compila sempre in cloud. Se all'avvio l'altra macchina manca (spenta, non collegata, versione incompatibile, progetto o chiave di firma assenti), Studio chiede con un proprio dialogo: attendere senza limite, affidare l'altra piattaforma al cloud, oppure pubblicare solo la propria. Senza una scelta entro 10 secondi parte il cloud, con il conto alla rovescia nel suo pulsante (F39). Se la build dell'altra macchina fallisce a metà, la sua piattaforma passa al cloud e il riepilogo finale lo dice. Fuori da Studio `npm run nightly` resta com'è oggi.

**Accettazione:** lanciata dal Mac con il PC collegato, la prerelease `nightly` contiene DMG e installer Windows della stessa versione, `nightly.json` con entrambe le piattaforme verificabili dall'aggiornamento, e il workflow cloud compila solo Linux; con il PC spento compare il dialogo con le tre scelte.

**Precisazione 2026-11-23:** «diceva che il macbook air non è online anche se lo è». Una macchina raggiungibile ma non pronta mostra il motivo del controllo fallito; «Attendi» registra i cambi di stato senza ripetere lo stesso errore. Prova in Chromium: il vero dialogo, con evento IPC di prova, mostra MacBook Air in linea e il blocco di firma e restituisce `scelta: cloud` dopo l'attivazione da tastiera. La build distribuita su due macchine resta da esercitare.

**Verifica del 2026-12-01 (percorso reale, Mac coordinatore + PIE-CN-LTC13):** `npm run nightly` sul commit `4137361f`. Il PC ha compilato e riportato installer e `worker.json`, ma il coordinatore li ha scartati («La build remota non ha prodotto worker.json») e Windows è passato al cloud: Studio scarica gli artefatti conservando la cartella relativa (`staging-nightly-worker/…`, correzione RV-L5) mentre `readWorkerManifest` li cercava nella radice. Corretto risolvendo manifest e installer dai percorsi restituiti da `risultato`; test `test/nightly-remote.test.ts` con la cartella reale. **Esito: non superata**; accettazione da ripetere con la prossima Nightly.

**Verifica del 2026-12-02 (percorso reale, dopo la correzione):** `npm run nightly` dal Mac sul commit `a6ec4a73`, con PIE-CN-LTC13 collegato. La prerelease `nightly` 1.10.1-nightly.1796195246891 contiene il DMG e l'installer Windows del PC. `nightly.json` riporta i checksum di entrambi sullo stesso commit, e il cloud compila solo Linux. **Esito: superata** per il caso con il PC collegato. Il dialogo con il PC spento resta da esercitare.

**Verifica del 2026-12-24 (F39, Chromium, vero dialogo con IPC simulato):** senza risposta il dialogo restituisce `scelta: cloud` dopo 10 secondi; «Attendi» ferma il conto e non parte altro; una seconda domanda in coda non azzera il conto della prima e riceve il proprio; una risposta non recapitata mostra l'errore e ferma il conto. **Esito: superata** con dati simulati; `npm run nightly` reale con il PC spento resta da esercitare.

**Precisazione del 2026-12-28 (NLC-012):** dal Mac Windows si compila su GitHub, in parallelo; il PC collegato è la riserva, con `npm run nightly -- --remote` o se GitHub non accetta il run. Richiesta dell'utente: «sicuramente fai i punti da 1 a 4 come consigliato». Dal PC il comportamento non cambia.

**Precisazione del 2026-12-31 (NLC-017):** dal PC l'intera pubblicazione passa al Mac collegato, che compila il DMG e avvia Windows e Linux su GitHub. Richiesta dell'utente: «tanto il Mac è sempre acceso quindi la build la può fare sempre lui». Senza Mac, o con `--no-remote`, vale il percorso precedente. Non ancora provata fra i due computer.

## R-MI-38 — Aggiornare l'altra macchina con un clic

**Fonti:** F28. Precisa R-MI-10 e completa la riga R-MI-10 della tabella (indicazione e aggiornamento comandato).

Quando un'altra macchina ha una versione di Studio diversa, la sua tessera, il pannello del progetto e la sua riga in Impostazioni › Altre istanze mostrano «Aggiorna Studio su M». Il comando porta M alla stessa versione della macchina da cui si clicca, se è pubblicata; altrimenti all'ultima del canale di chi clicca, e la domanda lo dice prima di partire. Se su M c'è lavoro in corso (agente al lavoro, domanda in attesa, job remoto di R-MI-36, file non salvati), M scarica subito e installa e riavvia appena è libera; intanto la tessera mostra «aggiornamento in attesa che finisca …». A fine Nightly distribuita (R-MI-37) Studio propone «Aggiorna entrambe». Nessuna macchina si aggiorna da sola perché si è aggiornata un'altra.

**Accettazione:** con M su una Nightly precedente, un clic da W porta M alla versione di W e il collegamento torna pieno; con un agente al lavoro su M l'installazione aspetta la fine del turno e la tessera lo dice.
**Precisazione del 2026-11-24 (F32):** l'ultima frase non vale più: una macchina più vecchia dello stesso canale si aggiorna da sola quando un'altra passa a una versione più recente (R-MI-64).
**Precisazione del 2026-12-23:** «Aggiorna Studio su M» apre la finestra degli aggiornamenti; la conferma separata è rimossa e lo stesso clic può portare anche omp, con un solo riavvio (AGG-007).

## R-MI-39 — Registro delle azioni remote

**Fonti:** F30. Precisa R-MI-09 («il registro di M riporta le azioni di W»).

Ogni macchina registra le azioni che un'altra macchina le fa fare e che cambiano qualcosa o eseguono: messaggi e risposte all'agente, scritture di file, operazioni Git, terminali aperti, job di R-MI-36, aggiornamenti di R-MI-38, inoltri di porta di R-MI-40, revoche, spostamenti di copie e di sessioni. Le sole letture non si registrano. Ogni voce dice quando, quale macchina, quale progetto e cosa. Il registro si consulta in Impostazioni › Altre istanze, «Attività» per ogni macchina, filtrabile per progetto, anche da un'altra macchina con l'ambito Lettura. Le voci più vecchie di 30 giorni si cancellano.

**Accettazione:** dal PC si invia un messaggio all'agente sul Mac, si salva un file e si lancia un job; nel registro del Mac compaiono tre voci col nome del PC, consultabili anche dal PC; aprire un file in sola lettura non aggiunge voci.

## R-MI-40 — Anteprima del server di sviluppo dell'altra macchina

**Fonti:** F30. Supera, per il solo server di sviluppo, l'esclusione del Browser di Studio dal vivo sui progetti remoti approvata in F16; parità MI11.

Un indirizzo `localhost:PORTA` scritto dall'agente o dal terminale di un progetto che gira su un'altra macchina diventa cliccabile: Studio apre un inoltro dalla porta di quella macchina a una porta locale e mostra la pagina nel Browser di Studio o nel browser di sistema, a scelta. Il pannello del progetto offre anche «Apri porta…» per indicare la porta a mano. Si inoltrano solo porte di `localhost` della macchina remota e serve l'ambito Terminale. L'inoltro si chiude chiudendo la scheda o il progetto, o quando la macchina si scollega; il ricaricamento a caldo del server di sviluppo continua a funzionare.

**Accettazione:** con `npm run dev` avviato sul Mac, dal PC il link scritto nel terminale apre il sito nel Browser di Studio; una modifica salvata sul Mac si vede sul PC senza ricaricare a mano; senza ambito Terminale il link non apre l'inoltro e lo dice.

## R-MI-41 — Corsie dello stesso progetto su macchine diverse

**Fonti:** F30. Usa R-MI-26 e R-MI-27.

Una corsia parte di base sulla macchina della sessione che la apre; dall'interfaccia di avvio e da `corsia_avvia` se ne può indicare un'altra fra quelle con una copia del progetto. Le corsie di tutte le macchine compaiono in un'unica barra delle corsie del progetto, ciascuna col glifo della propria macchina. L'integrazione di una corsia gira sulla macchina della corsia, nella sua copia; il risultato raggiunge le altre copie con la sincronizzazione dei commit. Gli eventuali conflitti si risolvono su quella macchina, anche comandandola da un'altra.

**Accettazione:** dal PC si avviano due corsie, una sul PC e una sul Mac; entrambe compaiono nella stessa barra con il loro glifo; integrata dal PC, la corsia del Mac porta i suoi commit nella copia del Mac e poi in quella del PC.

## R-MI-42 — Impostazioni di omp sincronizzate

**Fonti:** F30.

Le impostazioni di omp si possono sincronizzare fra le macchine abbinate: ruoli modello e impostazioni generali, agenti utente (`~/.omp/agent/agents`), skill utente, regole globali (`~/.omp/agent/AGENTS.md`), server MCP. Le credenziali non viaggiano mai: di un server MCP viaggia la configurazione, mentre i valori di `env` e `headers` restano su ogni macchina. La sincronizzazione è spenta di base e si accende per macchina e per categoria. Funziona per file e vince l'ultima modifica; se lo stesso file è cambiato su entrambe le macchine dall'ultimo giro, Studio mostra le due versioni e chiede quale tenere. Un ruolo si può fissare su una macchina («su questo Mac il ruolo X usa il modello A») e quell'eccezione non viaggia. Un ruolo che punta a un modello senza credenziali sulla macchina di arrivo viaggia comunque, e le Impostazioni di quella macchina lo segnalano come inutilizzabile finché non si accede al provider.

**Accettazione:** con la categoria agenti accesa, un agente creato sul Mac compare sul PC; un ruolo fissato sul PC resta com'è quando sul Mac lo si cambia; un file di regole cambiato su entrambe fa comparire la scelta fra le due versioni; nessun token MCP compare sull'altra macchina.

## R-MI-43 — Chiave della macchina sparita dal portachiavi

**Fonti:** F30. Precisa R-MI-34.

Se il portachiavi risponde ma la chiave della macchina non c'è più, Studio non crea da solo una nuova identità e non resta bloccato in silenzio: Impostazioni › Altre istanze mostra un avviso con tre scelte. «Riprova» serve se il portachiavi era bloccato. «Crea una nuova identità» avvisa che le altre macchine vanno riabbinate; su di esse compare la proposta di sostituzione per stesso nome di R-MI-29. «Lascia spento il collegamento» non cambia nulla. Non serve più cancellare a mano `instances.json`.

**Accettazione:** tolta la chiave dal portachiavi, all'avvio compare l'avviso; con «Crea una nuova identità» e un nuovo abbinamento, l'altra macchina propone di sostituire la vecchia voce con lo stesso nome.

## R-MI-44 — Decisioni su fork e rinomina condivise

**Fonti:** F30. Precisa R-MI-32, dove le decisioni valevano solo per la finestra che le prendeva.

La risposta a «unisci / non unire» per le copie senza origin con lo stesso primo commit viaggia fra le macchine collegate come la coda: vale ovunque e vince la più recente. Si cambia dal pannello del progetto su qualunque macchina.

**Accettazione:** rispondendo «non unire» sul Mac, il PC non pone la stessa domanda; cambiata la scelta dal PC, il Mac la segue.

## R-MI-45 — Tessera unita fin dall'avvio

**Fonti:** F31. Precisa R-MI-12 e R-MI-24.

Un progetto presente su più macchine compare come una sola tessera dal primo disegno della barra, senza clic e senza aspettare lo stato git della copia. L'identità del repository (`origin` normalizzato, primo commit) arriva con lo snapshot dell'host e si conserva nella cache delle macchine, quindi vale anche con l'altra macchina spenta. Lo stato git della copia la conferma o la corregge, ma non è più la condizione per unire. Le chiavi della cache di identità distinguono la macchina: due copie con lo stesso percorso su macchine diverse non si scambiano l'identità.

**Accettazione:** riavviare Studio su Windows con `omp-studio` presente su Windows e Mac: la barra mostra una sola tessera dal primo disegno, senza clic; con il Mac spento e il riepilogo in cache, la tessera è comunque una.
**Errore da evitare:** due tessere che si uniscono solo dopo un clic; tessere unite per errore perché due macchine usano lo stesso percorso.

## R-MI-46 — Diario e documenti del progetto committati da chi li scrive

**Fonti:** F31.

Quando `project_docs` scrive il diario (`docs/diario/AAAA-MM.md`) o un documento di progetto in un repository git, committa subito solo i file che ha scritto, con un messaggio «diario: …» o «docs: …», senza includere altro già in stage né file dell'utente. Se il commit non è possibile (merge o rebase in corso, HEAD staccato, errore di git) il file resta modificato e il tool lo dice nel risultato. Il commit non viene mai pubblicato da solo (resta R-MI-26: nessun push automatico).

**Accettazione:** a fine Nightly l'agente aggiorna il diario: `git status` resta pulito e c'è un commit «diario: …» con il solo file del diario; con altri file in stage, quelli restano in stage e fuori dal commit.
**Errore da evitare:** working tree sporco dopo un aggiornamento del diario; commit che trascina modifiche dell'utente.
**Precisazione del 2026-11-24 (F32):** il diario modificato con edit diretti si committa anche a fine turno (R-MI-60).

## R-MI-47 — Avanzamento con file sporchi che i commit non toccano

**Fonti:** F31. Precisa R-MI-27.

Una copia indietro con modifiche non committate avanza lo stesso se i commit in arrivo non toccano i file modificati: le modifiche restano dove sono, come con `git pull --autostash`. Se li toccano, Studio salva un'istantanea delle modifiche (la stessa di R-MI-28), avanza e la riapplica; se la riapplicazione va in conflitto, ripristina la copia com'era e la lascia «da aggiornare», dicendo quale file blocca. Restano i vincoli di R-MI-27 sull'agente al lavoro, i file non salvati nell'editor e le automazioni.

**Accettazione:** commit sul Mac che tocca `src/a.ts`, copia di Windows con `docs/diario/2026-11.md` modificato: Windows avanza e il diario resta modificato; con modifiche locali in conflitto con il commit in arrivo la copia resta intatta e risulta «da aggiornare» con il nome del file.
**Errore da evitare:** perdere modifiche non committate; avanzamento bloccato da un file che i commit non toccano.

## R-MI-48 — Il solo diario si unisce da sé

**Fonti:** F31. Eccezione approvata a «mai merge automatici» di R-MI-27.

Se la stessa branch è divergente fra due copie e, dal punto di separazione, i commit di entrambe le parti toccano solo file sotto `docs/diario/`, la sincronizzazione unisce le due storie con l'unione per righe (driver `union` di git), senza conflitti. Per non produrre due commit di unione diversi, unisce una sola delle due macchine, scelta in modo deterministico (identificativo di macchina minore); l'altra avanza poi con il fast-forward di R-MI-27. Valgono gli stessi vincoli di cartella libera di R-MI-27 e R-MI-47. Se anche un solo commit tocca altri file, resta la divergenza di R-MI-22.

**Accettazione:** diario committato su Mac e su Windows nello stesso giorno: entro due giri di sincronizzazione le due copie hanno la stessa cima, il file contiene le righe di entrambe e la striscia di divergenza non compare; con un commit che tocca anche `src/` la striscia compare come oggi.
**Errore da evitare:** due commit di unione diversi che fanno divergere di nuovo; righe del diario perse; unione automatica di file che non sono il diario.
**Precisazione del 2026-11-24 (F32):** l'unione è ora un caso di R-MI-61: la costruisce qualunque macchina disponibile, con un commit identico ovunque, e la regola per righe del diario vale in ogni operazione git (R-MI-59). La macchina con id minore non decide più.

## R-MI-49 — Chip «Macchine» nella barra di stato

**Fonti:** F31.

Con almeno una macchina abbinata, la barra di stato mostra un chip «Macchine» con un punto di stato per ogni macchina (in linea, spenta, relay non raggiungibile, versione incompatibile) e un indicatore animato mentre una sincronizzazione delle copie è in corso. Il popover elenca ogni macchina con: stato e motivo, via (diretta o relay) e latenza, ultima sincronizzazione, copie da aggiornare o divergenti con il motivo, job in corso (R-MI-36), aggiornamento in corso o disponibile (R-MI-38), e porta al dettaglio della macchina in Impostazioni › Dispositivi.

**Accettazione:** con il Mac in linea il chip mostra il punto verde; spegnendo il Mac il punto cambia entro un minuto; durante un giro di sincronizzazione l'indicatore si anima; il clic sul popover porta al dettaglio della macchina giusta.
**Errore da evitare:** il chip che apre la sezione sbagliata (difetto del 2026-11-23: il chip della macchina apriva Studio Remote).

## R-MI-50 — Sincronizzazione visibile sulla tessera

**Fonti:** F31. Precisa R-MI-19 e R-MI-23.

Sulla tessera di un progetto su più macchine le frecce del glifo si animano mentre la sincronizzazione delle copie di quel progetto è in corso. L'anteprima al passaggio del mouse aggiunge «sincronizzata N min fa» (o «mai sincronizzata», «sincronizzazione in corso»). L'animazione rispetta la preferenza di movimento ridotto.

**Accettazione:** durante un giro le frecce si muovono e l'anteprima dice «sincronizzazione in corso»; a giro finito dice «sincronizzata adesso»; con movimento ridotto le frecce non si muovono e resta il testo.

## R-MI-51 — Avvisi sugli eventi delle macchine

**Fonti:** F31.

**Precisazione (2026-12-29, F40):** sostituisce la parte sulla presenza. Una macchina inattiva che cade o torna in linea non produce avvisi: lo stato si legge nella barra di stato, nelle schede e nel composer. Se cade mentre un agente ci lavora, l'avviso compare solo nelle chat di quella macchina, dopo 30 secondi di assenza, con «Cambia macchina»; sparisce al ritorno, senza un avviso di ritorno, e si può chiudere (IMP-008).

**Precisazione (2026-12-30, F41):** gli esiti delle copie (commit arrivati, copie unite, avanzamento bloccato) si mostrano solo se il progetto è a schermo, da una qualunque delle sue copie. Fuori dal progetto si considerano già annunciati: tornandoci non compaiono in ritardo.

Studio mostra un avviso breve, non bloccante, quando: arrivano commit dall'altra macchina e la copia avanza («3 commit arrivati dal Mac»); l'unione del diario di R-MI-48 è avvenuta; un avanzamento resta bloccato e perché (agente al lavoro, file in conflitto, file non salvati). Lo stesso evento non si ripete finché lo stato non cambia; all'avvio non si annuncia nulla di già noto. Aspetto e tempi: GRA-025.

**Accettazione:** spegnendo il Mac senza agenti al lavoro non compare nulla, e nemmeno riaccendendolo; spegnendolo durante un turno, dopo 30 secondi la sua chat dice «MacBook non raggiungibile» e l'avviso sparisce quando torna; un commit sul Mac produce «1 commit arrivato dal MacBook» quando la copia avanza.
**Errore da evitare:** avvisi ripetuti a ogni giro; avvisi all'avvio per lo stato già noto.

## R-MI-52 — Una sola sezione «Dispositivi» nelle Impostazioni

**Fonti:** F31. Sostituisce nell'interfaccia le sezioni «Remote» e «Altre istanze»; non toglie funzioni.

Le Impostazioni hanno una sola sezione «Dispositivi». In testa c'è questo computer: un solo nome, usato sia per i computer abbinati sia per Studio Remote, e il «Server di collegamento» (R-MI-56). Sotto c'è un elenco unico di computer e telefoni, ciascuno con il proprio stato. Una riga apre il dettaglio del dispositivo: per un computer stato e via, ambiti di permesso, aggiornamento di Studio (R-MI-38), job (R-MI-36), sincronizzazione di omp (R-MI-42), registro attività (R-MI-39), revoca; per un telefono stato e disconnessione. Un solo pulsante «Aggiungi dispositivo» apre il percorso guidato: computer in rete locale (R-MI-54), computer con codice (R-MI-53, R-MI-55), telefono (R-REM-25). Gli avvisi di R-MI-29 (vista l'ultima volta, sostituzione) e R-MI-43 (chiave mancante) stanno qui.

**Accettazione:** non esistono più due voci separate nel menu delle Impostazioni; cambiare il nome di questo computer lo cambia per il telefono e per le altre macchine; ogni funzione delle due sezioni precedenti si raggiunge dalla nuova.
**Errore da evitare:** due nomi per lo stesso computer; un'impostazione delle sezioni precedenti non più raggiungibile.

**Cutover (2026-11-23):**

| Da | A | Esito |
|---|---|---|
| Impostazioni › Remote (abilita, stato, nome, relay, dispositivi, dimentica abbinamento, abbina) | Dispositivi: testata, elenco telefoni, dettaglio, «Aggiungi dispositivo» | Spostato |
| Impostazioni › Altre istanze (abilita, nome, relay iroh e token, codice, peer, permessi, aggiornamento, job, sync omp, attività, revoca, avvisi) | Dispositivi: testata, «Avanzate» del server, dettaglio del computer, «Aggiungi dispositivo» | Spostato |
| «Altre macchine» (finestra con la PWA del relay) | Dettaglio dei computer dalla sezione Dispositivi | Spostato |

## R-MI-53 — Il codice porta relay e token

**Fonti:** F31. Precisa R-MI-16.

Il codice di abbinamento di un computer contiene l'indirizzo del relay iroh e, se c'è, il suo token. Una macchina che non ha ancora configurato il collegamento lo adotta incollando il codice: non serve configurare né accendere nulla prima. Se ha già un relay diverso, Studio chiede se passare a quello del codice.

**Accettazione:** su un'installazione nuova, «Aggiungi dispositivo › Ho un codice», incollare il codice del Mac: l'abbinamento riesce senza altri campi e il relay risulta configurato.

## R-MI-54 — Scoperta in rete locale con conferma a 6 cifre

**Fonti:** F31. Precisa R-MI-16.

Con «Aggiungi dispositivo» aperto, i computer con Studio sulla stessa rete locale compaiono da soli (scoperta mDNS di iroh, senza servizi esterni). Scelto un computer, entrambi gli schermi mostrano le stesse 6 cifre, ricavate dalle chiavi delle due macchine; l'abbinamento si completa solo se l'altra macchina accetta. Fuori da questo percorso la macchina non si annuncia in rete come disponibile all'abbinamento.

**Accettazione:** Mac e PC sulla stessa rete: il Mac compare nell'elenco del PC; il PC sceglie il Mac, il Mac mostra la richiesta con le stesse 6 cifre e, accettando, entrambe risultano abbinate; rifiutando non resta nulla.
**Errore da evitare:** abbinamento senza conferma dall'altra macchina; macchine annunciate in rete mentre nessuno sta abbinando.

## R-MI-55 — Codice corto fra reti diverse

**Fonti:** F31. Precisa R-MI-16.

Se il server di Studio Remote è configurato, il codice da digitare è corto (`XXXX-XXXX`): Studio deposita il codice completo sul relay di Studio Remote per 10 minuti, cifrato con una chiave ricavata dal codice corto, e l'altra macchina lo ritira una sola volta. Il relay non può leggerlo. Il codice completo resta disponibile da copiare per chi non usa Studio Remote.

**Accettazione:** dal PC in ufficio si digita il codice corto mostrato dal Mac a casa: l'abbinamento riesce; un secondo ritiro dello stesso codice fallisce; dopo 10 minuti il codice non vale più.
**Errore da evitare:** il codice completo leggibile dal relay; codici corti riutilizzabili.

## R-MI-56 — Un solo «Server di collegamento»

**Fonti:** F31. Precisa R-MI-16 e R-MI-17.

L'utente inserisce un solo indirizzo, quello del relay di Studio Remote. Studio ricava da lì l'indirizzo del relay iroh, che il server dichiara a chi si autentica; il token del relay iroh viaggia con il codice di abbinamento (R-MI-53). In «Avanzate» restano modificabili i due indirizzi e il token separati, per i server che non dichiarano il relay iroh.

**Accettazione:** con il server che dichiara il relay iroh, inserire solo `https://studio.myapollo.it` basta per telefono e computer; con un server che non lo dichiara, «Avanzate» chiede il relay iroh e lo dice.

## R-MI-57 — Copie pronte quando ti siedi

**Fonti:** F32. Precisa R-MI-26 («entro il successivo aggiornamento dello stato»). D-P3 del [piano prestazioni](prestazioni.md) approva l'annuncio delle cime con controllo nel battito al posto delle richieste ripetute fra peer aggiornati. Con un peer precedente resta il controllo periodico. Il comportamento e l'accettazione qui sotto restano invariati; la prova con due macchine è distinta dai test simulati.

Il giro di sincronizzazione delle copie parte da solo, senza aspettare il minuto: quando l'altra macchina committa o cambia branch, quando torna in linea, quando la finestra torna in primo piano, quando si apre il progetto e quando un agente finisce il turno. Un giro fallito si ritenta con attesa crescente; se continua a fallire compare un avviso con il motivo, una volta sola finché il motivo non cambia. Una copia è «occupata» solo se un agente sta davvero lavorando o aspetta una risposta in quella cartella (su questa macchina o guidato da un'altra), se l'editor ha file non salvati di quella cartella o se un'automazione la tiene: una chat aperta e ferma, su questa o sull'altra macchina, e i file non salvati di un altro progetto non la occupano.

**Accettazione:** con Windows in linea e ferma, un commit sul Mac arriva su Windows entro 10 secondi; con la chat dello stesso progetto aperta e ferma su entrambe le macchine l'avanzamento avviene lo stesso; un file non salvato in un altro progetto non blocca nulla; riaccendendo il Mac il giro parte subito.
**Errore da evitare:** «da aggiornare» per una cartella dove nessuno lavora; errori di giro che restano solo nel pannello.

## R-MI-58 — I commit arrivati su GitHub si applicano da soli

**Fonti:** F32. Cambia R-MI-26 nella parte «se `origin` c'è, lo si legge come oggi».

Dopo ogni lettura di `origin` (periodica, al ritorno in primo piano, dopo un avanzamento dalla gemella) una branch che è soltanto indietro rispetto alla sua upstream avanza con un fast-forward, con le stesse regole della gemella: cartella libera (R-MI-57), file sporchi non toccati lasciati dove sono e file toccati salvati e riapplicati (R-MI-47), mai merge, rebase o reset verso `origin`. L'avviso dice «N commit arrivati da GitHub» invece di chiedere la pull. Se l'avanzamento è bloccato resta l'avviso di oggi con il motivo. Dopo un avanzamento dalla gemella Studio rilegge `origin`, così i commit già pubblicati dall'altra macchina non risultano «da pubblicare».

**Accettazione:** commit e push dal Mac spento subito dopo: Windows, tornata in primo piano, avanza da sola e non propone la pull; con un file locale in conflitto con i commit in arrivo la copia resta intatta e l'avviso nomina il file.
**Errore da evitare:** merge o rebase verso `origin` fatti da Studio; «da pubblicare» per commit che sono già su GitHub.

## R-MI-59 — Il diario non va mai in conflitto

**Fonti:** F32. Estende R-MI-48 alle modifiche non committate e a ogni operazione git.

In ogni repository di un progetto Studio dichiara per `docs/diario/**` l'unione per righe di git (`merge=union` negli attributi locali del repository, `.git/info/attributes`, non versionati). Vale per la sincronizzazione delle copie, per la riapplicazione delle modifiche locali di R-MI-47, per la pull con autostash, per rebase, merge e stash fatti da Studio o dall'utente nel terminale. Nessun altro file riceve questa regola.

**Accettazione:** riga di diario non committata sul Mac e riga committata su Windows nello stesso file: il Mac avanza da solo e il file contiene entrambe le righe, modificato come prima; una pull con autostash nello stesso caso non lascia nulla nello stash.
**Errore da evitare:** righe del diario parcheggiate nello stash o perse; unione per righe applicata a file che non sono il diario.

## R-MI-60 — Il diario si committa a fine turno

**Fonti:** F32. Precisa R-MI-46.

Quando un turno di un agente finisce e un file del diario (`docs/diario/AAAA-MM.md`) del repository della sessione risulta modificato, Studio lo committa da solo con le regole di R-MI-46: solo i file del diario, `commit --only`, messaggio «diario: AAAA-MM-GG», nessun push, nessun commit con merge o rebase in corso o HEAD staccato. Vale anche per le sessioni guidate da un'altra macchina e per le automazioni, perché lo fa la macchina che esegue.

**Accettazione:** un agente aggiunge una riga al diario con una modifica diretta: a fine turno `git status` è pulito e c'è un commit «diario: …» con il solo diario; con altri file in stage quelli restano in stage.
**Errore da evitare:** commit di file diversi dal diario; diario sporco a fine turno che blocca la sincronizzazione.

## R-MI-61 — Copie divergenti unite da sole quando non c'è conflitto

**Fonti:** F32. Cambia R-MI-27 («mai merge automatici») e R-MI-22; sostituisce in R-MI-48 la regola «unisce la macchina con id minore».

Quando la stessa branch ha commit propri su due copie, Studio prova l'unione senza toccare nulla (`git merge-tree`, con la regola del diario di R-MI-59). Se git non trova conflitti, qualunque macchina disponibile costruisce il commit di unione in modo identico (genitori nell'ordine degli id delle macchine, albero dell'unione, autore, date e messaggio fissi), così due macchine che uniscono insieme producono lo stesso commit; poi la copia avanza con le regole di R-MI-27 e R-MI-47 e l'altra fa fast-forward. Se git trova conflitti, la striscia di R-MI-22 resta, nomina i file e offre «Risolvi», che affida l'unione a un agente su questa macchina con il compito già scritto (branch, macchina, file in conflitto, verifica e commit). L'unione del solo diario di R-MI-48 diventa un caso di questa regola.

**Accettazione:** commit su `src/a.ts` sul Mac e su `src/b.ts` su Windows: entro due giri le due copie hanno la stessa cima, con un solo commit di unione; commit sulla stessa riga dello stesso file: la striscia nomina il file e «Risolvi» apre l'agente con il compito.
**Errore da evitare:** due commit di unione diversi; unione con conflitti scritta nei file; unione mentre un agente lavora nella cartella.

## R-MI-62 — Cambiare macchina senza attese

**Fonti:** F32. Precisa R-MI-14 («su una sessione ferma») e R-MI-25.

Dall'indicatore sotto il composer o con `Ctrl+Alt+↑/↓`: una chat vuota passa subito all'altra macchina, senza domande e senza spostare nulla. Una chat ferma si sposta come in R-MI-14; se le copie non sono sullo stesso commit Studio le allinea prima da solo (fast-forward nella direzione che serve, R-MI-61 se divergono) e si ferma solo davanti a un conflitto. Se l'agente sta lavorando o aspetta una risposta, lo spostamento si prenota: sotto il composer compare «Passa a M a fine turno · Annulla» e lo spostamento parte da solo appena il turno finisce. Quando qualcosa impedisce davvero il cambio, il messaggio dice cosa (agente al lavoro, domanda in attesa, file non salvati in quella cartella, conflitto) e dove.

**Accettazione:** chat vuota su Windows, clic su Mac nell'indicatore: la chat successiva parte sul Mac senza dialoghi; chat ferma con la copia di partenza indietro di un commit: lo spostamento riesce; durante un turno il cambio si prenota e avviene a turno finito; «Annulla» lo toglie.
**Errore da evitare:** «aspetta la fine del turno» con nessun agente al lavoro; spostamento a metà turno.

**Precisazione del 2026-12-30 (F42):** l'attesa a fine turno resta, ma non è più l'unica strada: vedi R-MI-101. «Al lavoro» comprende i subagenti rimasti attivi dopo la fine del turno principale.

## R-MI-101 — Interrompere, spostare e far ripartire

**Fonti:** F42. Precisa R-MI-62 e COM-007.

Se l'agente di questa chat o i suoi subagenti lavorano, o c'è una sua domanda in attesa, la scheda dello spostamento propone subito «Interrompi e continua su M»: controlla che M risponda, ferma agente e subagenti, sposta chat e modifiche e su M manda da sola la richiesta di riprendere. Chi non sceglie aspetta come in R-MI-62. Il motivo di uno spostamento fallito si scrive anche in `studio.log`.

**Accettazione:** due subagenti al lavoro su Windows, «Interrompi e continua su Mac»: nessuno dei due continua su Windows, le modifiche arrivano sul Mac e l'agente riparte lì senza altri clic.
**Errore da evitare:** agente fermato per una macchina spenta o per una chat non trasferibile; modifiche portate via mentre un subagente scrive; ripartenza quando il lavoro era già finito.
**Prova del 2026-12-31, non riuscita:** chat sul Mac comandata da Windows, due subagenti. Agente e subagenti fermati, poi «Invalid session transcript»: `session_move.rs` cercava l'intestazione nella prima riga, dove omp scrive `title`. Corretto lo stesso giorno: la riga del titolo si salta e non conta nel confronto fra le copie, e la chat si verifica prima di fermare l'agente. Test Rust `la_riga_del_titolo_non_ferma_lo_spostamento_ne_il_ritorno`, `test/session-move-safety.test.ts`. Andata e ritorno fra le due macchine da riprovare.
**Seconda prova del 2026-12-31, non riuscita:** stessa chat, Nightly 2.0.3-nightly.5 su entrambe. Agente fermato, chat e file arrivati, ma «Impossibile riaprire la sessione»: omp su Windows è stato pronto dopo 27 s e Studio ne aspettava 15. Per lettura del codice la ripresa falliva comunque: confrontava l'identità della chat al frame `ready`, prima che `get_state` la dicesse. «Riprova» rifaceva l'export di una chat già congelata. Corretti attesa e identità (`waitUntilResumed`), nuovo tentativo senza secondo export (`openArrived`) e avviso di chiusura voluta (`movedTo` in `studio_exit`). Prove: `test/agent-session-recovery.test.ts`, `test/session-move-safety.test.ts`. Andata e ritorno fra le due macchine da riprovare.

## R-MI-102 — Un solo posto per lo spostamento, visibile su ogni computer

**Fonte e stato:** attivo, chiesto il 2026-12-31: «la grafica si vede solo sul computer da cui ho fatto partire il trasferimento ma non sull'altro […] secondo me dovrebbe vedersi ovunque»; «è tutto un po' troppo raffazzonato e buttato lì a caso, va riorganizzato e raggruppato». Precisa R-MI-14, R-MI-81, COM-005, COM-007, COM-008 e COM-009. Grafica scelta il 2026-12-31: variante C, «Tutto dentro il velo», del design `trasferimento-chat-fra-computer`; V2 approvata lo stesso giorno («ok sì va bene, procedi»).

Conferma, attesa, avanzamento, errori ed esito dello spostamento usano una sola superficie, nello stesso punto. Partenza, arrivo e ogni altra finestra sulla stessa corsia vedono lo stesso stato.

**Dopo l'arrivo (2026-12-31):** «deve farmi controllare la conversazione come si può fare quando parte una conversazione, cioè io dal pc posso far partire una conversazione sul mac e gestirla completamente dal pc windows». La finestra di partenza resta sulla chat e la guida per intero, con l'indicatore sulla macchina dove gira. Sostituisce, per quella finestra, la «sola lettura» di R-MI-14: resta vietato solo un secondo agente sulla copia di partenza.

**Accettazione:** sposto una chat dal Mac al PC: tutti e due mostrano passi e tempo; se la riapertura fallisce, «Riapri» compare su entrambi e funziona da entrambi.
**Errore da evitare:** una scheda per la conferma e un'altra per l'errore; un computer che resta muto mentre riceve una chat; «sola lettura» sul computer da cui la chat è partita.

**Implementazione 2026-12-31:** guida una sola finestra, quella che ha chiesto lo spostamento (`sessionMove.ts`). `moveViews.ts` pubblica il suo stato alle macchine collegate (`move_state`, ripetuto ogni 10 s e scaduto dopo 35) e riceve i clic (`move_answer`); con uno Studio precedente dall'altra parte il velo si vede solo da chi guida. `MovePanel.svelte` è l'unico pannello, nel velo (`MachineTransitVeil`) o nella fascia sopra la chat per le attese lunghe. Il riquadro `MovedSessionDialog` resta solo per rileggere una chat spostata quando l'altro computer non risponde.
**Verifica:** `test/move-views.test.ts`, `test/session-move-safety.test.ts`, test Rust `una_chat_senza_processo_si_congela_solo_se_nessuno_la_tiene_aperta`. Due computer reali da provare.

## R-MI-103 — La finestra passa alla chat in corso

**Fonte e stato:** attivo, approvato il 2026-12-31 («ok fixiamo queste cose») sulla segnalazione «dal pc windows anche se questa sessione sta girando lì non la vedo». Precisa R-MI-91 e R-MI-94.

Se un altro computer apre una chat in una corsia di questa macchina, la finestra locale ferma su una chat vuota passa a quella. Se ha una chat con contenuto resta dov'è e propone «Apri».

**Scenario:** riavvio Studio su entrambi; il Mac riapre per primo la chat che vive sul PC: il PC, su una chat nuova e vuota, la mostra da solo.

**Implementazione 2026-12-31:** `liveChat.svelte.ts` e comando locale `rpc_remote_chats`. Prove: `test/live-chat.test.ts`, test Rust `le_chat_aperte_da_un_altra_macchina_si_distinguono_da_quelle_locali`. Due computer reali da provare.

## R-MI-104 — Aggiornamento guidato del server

**Fonte e stato:** attivo, approvato il 2027-01-02 («sì implementiamo l'aggiornamento guidato») sulla domanda «nelle impostazioni gestione macchine col server diamo la possibilità di aggiornare l'immagine del server in modo rapido?». Precisa R-MI-56; resta valido il punto 14 del Gate R44 in `docs/DECISIONS.md`: il server non si aggiorna da solo e Studio non esegue nulla sul server.

In Impostazioni › Dispositivi, la sezione del server dice quando l'immagine è indietro anche se il protocollo è ancora compatibile, con versione attuale e da raggiungere. Offre «Copia comando» e «Copia istruzioni per un agente». Senza un aggiornamento noto gli stessi comandi restano nel gruppo chiuso «Aggiorna il server». Un server stabile si confronta con l'ultima stabile, anche se Studio è una Nightly.

**Scenario:** server 1.12.0 e Studio 2.0.0: la sezione mostra «1.12.0 → 2.0.0»; eseguito il comando sul server, alla riconnessione l'avviso sparisce.

**Limite:** le immagini `nightly` portano la data invece del progressivo; un server Nightly si segnala solo quando la sua base è superata.

**Implementazione 2027-01-02:** `serverUpdate.ts` e `ServerUpdate.svelte`. Prova delle regole: `test/settings-devices.test.ts`. Aggiornamento di un server reale da provare.

## R-MI-63 — Le modifiche non committate seguono il cambio di macchina

**Fonti:** F32. Cambia R-MI-28 («Studio offre»).

Cambiando macchina con modifiche non committate sulla copia di partenza, Studio le porta sulla copia di arrivo senza chiedere, con il procedimento di R-MI-28 (prima allineamento, poi istantanea, pulizia della partenza solo dopo la conferma dell'arrivo, istantanea recuperabile su entrambe). Un avviso breve dice «Portate N modifiche da M» con «Annulla», che le riporta indietro con lo stesso procedimento. Restano i vincoli di R-MI-28 sull'agente al lavoro: in quel caso il trasferimento si prenota con il cambio (R-MI-62).

**Accettazione:** due file modificati sul Mac, passaggio a Windows: i file compaiono su Windows e il Mac torna pulito senza domande; «Annulla» li riporta sul Mac.
**Errore da evitare:** modifiche spostate mentre un agente lavora; partenza ripulita prima della conferma dell'arrivo.

## R-MI-64 — Le altre macchine si aggiornano da sole quando sono libere

**Fonti:** F32. Cambia R-MI-38 («nessuna macchina si aggiorna da sola perché si è aggiornata un'altra»).

Quando questa macchina passa a una versione di Studio più recente, chiede alle macchine abbinate con una versione più vecchia di aggiornarsi alla stessa versione con il procedimento di R-MI-38, che installa e riavvia solo quando la macchina è libera. Una macchina con una versione più recente di questa non riceve richieste. Il modale di aggiornamento di Studio, se ci sono macchine abbinate, mostra una riga per macchina con versione, stato («aggiornata», «in attesa che finisca …», «spenta») e «Aggiorna» per lanciarlo subito. Le indicazioni «versione diversa» compaiono solo quando la versione base è davvero incompatibile (R-MI-10); due Nightly della stessa base non sono un avviso ma un aggiornamento in corso o in attesa.

**Accettazione:** il Mac si aggiorna a una Nightly nuova: Windows, ferma, si aggiorna da sola alla stessa versione; con un agente al lavoro su Windows l'installazione aspetta la fine del turno; il modale di aggiornamento del Mac mostra la riga di Windows con lo stato e «Aggiorna».
**Errore da evitare:** due macchine che si chiedono a vicenda di aggiornarsi; riavvio con un agente al lavoro.

## R-MI-65 — Il push destinato al rifiuto non parte

**Fonti:** F32. Il push resta sempre una scelta dell'utente (R-MI-26).

Se la branch è indietro rispetto alla sua upstream dopo una lettura appena fatta di `origin`, «Pubblica» non tenta un push che GitHub rifiuterebbe: dice quanti commit mancano e offre «Scarica e pubblica», che fa la pull (con le regole di R-MI-59 sul diario) e poi il push.

**Accettazione:** commit locale e un commit nuovo su GitHub: «Pubblica» propone «Scarica e pubblica» e, scelto, il branch risulta pubblicato senza errori di git.
**Errore da evitare:** errore grezzo di push rifiutato mostrato all'utente.

## R-MI-66 — Il portachiavi non chiede la password dopo gli aggiornamenti

**Fonti:** F32. Precisa R-MI-34.

La chiave della macchina resta nel portachiavi (R-MI-34), ma l'accesso concesso con «Consenti sempre» deve valere anche per le versioni successive di Studio. Causa verificata il 2026-11-24 sul Mac: l'elemento `omp-studio-instance` ha nell'elenco delle partizioni un `cdhash:` per ogni build a cui è stato concesso l'accesso (quattro al momento della verifica), perché l'app firmata con il certificato self-signed non ha un Team ID; ogni build nuova ha un hash diverso e macOS chiede di nuovo.

**Accettazione:** dopo «Consenti sempre» su una versione, l'aggiornamento successivo di Studio si avvia senza richieste del portachiavi.
**Errore da evitare:** chiave spostata in chiaro su disco per evitare la richiesta.

## R-MI-67 — Ogni macchina conosce la versione di omp delle altre

**Fonti:** F33.

Studio legge la versione di omp di ogni macchina abbinata in linea con una versione di Studio compatibile (R-MI-10): quando la macchina torna in linea, quando cambia la sua versione di Studio o quella di omp di questa macchina, e comunque ogni 10 minuti. Una macchina con Studio incompatibile si allinea prima su Studio (R-MI-64) e poi su omp al rientro.

**Accettazione:** il Mac aggiorna omp: entro il rientro o 10 minuti Windows conosce la nuova versione del Mac.
**Errore da evitare:** versione di omp letta da una macchina spenta o rimasta in cache dopo l'aggiornamento.

## R-MI-68 — La macchina da cui si guarda propone di allineare omp

**Fonti:** F33. **Sostituito il 2026-12-23 da AGG-007** (`aggiornamenti.md`): la domanda automatica non compare più, l'omp indietro si vede e si aggiorna dalla finestra degli aggiornamenti.

Se omp su un'altra macchina è più vecchio di qui, Studio chiede «Aggiornare omp su {macchina}?» con le due versioni; se è più nuovo, chiede di aggiornare omp qui. Una domanda per (macchina, versione di là, versione di qui) finché l'app resta aperta: «Non ora» non la ripete. Mai verso una versione più vecchia. Vale anche dopo un aggiornamento di Studio sull'altra macchina, al suo rientro.

**Accettazione:** omp 18.20 sul Mac e 18.18 su Windows: il Mac chiede di aggiornare Windows, Windows chiede di aggiornare sé stessa; «Non ora» non torna finché le versioni restano quelle.
**Errore da evitare:** domande ripetute a ogni lettura; proposta di tornare a una versione più vecchia.

## R-MI-69 — omp si aggiorna sull'altra macchina con un clic

**Fonti:** F33. Precisa R-MI-06.

«Aggiorna» avvia sull'altra macchina `omp update` e poi il riavvio completo di R-MI-70, che aspetta che la macchina sia libera (agenti al lavoro, domande in attesa, job, file non salvati, come R-MI-38). Una sola esecuzione per volta su ogni macchina: una seconda richiesta mentre la prima è in corso viene rifiutata. La macchina che ha chiesto mostra a che punto è e l'eventuale errore.

**Accettazione:** dal Mac «Aggiorna» su Windows libera: Windows aggiorna omp, si riavvia e torna in linea con la nuova versione; con un agente al lavoro il riavvio aspetta la fine del turno.
**Errore da evitare:** riavvio con un agente al lavoro; due `omp update` contemporanei sulla stessa macchina.

## R-MI-70 — Dopo l'aggiornamento di omp Studio si riavvia davvero

**Fonti:** F33.

Dopo un aggiornamento di omp, locale o chiesto da un'altra macchina, Studio si chiude e si riapre: ogni processo omp (agenti e terminali) si chiude e i nuovi partono con il binario aggiornato. Il semplice ricaricamento dell'interfaccia non basta perché lascia vivi i processi omp vecchi.

**Accettazione:** aggiornato omp e scelto «Riavvia», nessun processo omp della versione precedente resta in esecuzione e Studio torna aperto.
**Errore da evitare:** ricaricare la sola interfaccia dichiarando l'aggiornamento applicato.

## R-MI-71 — Mai un repository lasciato in conflitto

**Fonti:** F34 (scelta A del 2026-11-28). Caso osservato il 2026-11-28 alle 11:47: «Sincronizza» di Studio (pull con rebase e autostash) ha lasciato `CHANGELOG.md` e `CHANGELOG.en.md` con i marcatori di conflitto e le modifiche locali nello stash; due autostash simili del 7/11 e del 13/11 sono ancora nella lista degli stash.

Ogni operazione git che Studio esegue da sé o su richiesta (pull, «Sincronizza», avanzamento e unione delle copie, cambio di macchina) finisce in uno di due stati: riuscita, oppure il repository esattamente com'era prima, con un messaggio che nomina i file che bloccano e la macchina. Le modifiche non committate si riapplicano con lo stesso meccanismo a istantanea di R-MI-47; se la riapplicazione confligge si torna indietro.

**Accettazione:** con una riga non committata su `src/a.ts` e un commit in arrivo sulla stessa riga, «Sincronizza» non lascia marcatori, non lascia voci nello stash e il file resta com'era; il messaggio nomina `src/a.ts`.
**Errore da evitare:** marcatori di conflitto nei file, stash dimenticati, rebase a metà.

## R-MI-72 — Unione per righe dei file che si allungano

**Fonti:** F34 (scelta B del 2026-11-28).

Come il diario (R-MI-59), anche `CHANGELOG*.md` e `docs/progetto/*.md` si uniscono per righe in ogni operazione git di Studio e in tutti i progetti: due macchine che aggiungono una voce nello stesso punto ottengono entrambe le voci, senza conflitto. La regola si scrive negli attributi locali del repository (`info/attributes` della cartella git comune), non nel `.gitattributes` versionato.

**Accettazione:** il Mac e Windows aggiungono ciascuno una riga sotto `## [Unreleased]` di `CHANGELOG.md`; dopo il giro delle copie (o una pull) il file contiene entrambe le righe e nessun marcatore.
**Errore da evitare:** unione per righe estesa a file di codice o a JSON.

## R-MI-73 — Il lavoro dell'agente diventa un commit a fine turno

**Fonti:** F34 (scelte C, C1, C2 del 2026-11-28).

Nei progetti presenti su più macchine collegate, a fine turno dell'agente Studio committa i soli file che l'agente ha cambiato in quel turno (confronto fra lo stato all'inizio e alla fine del turno, file nuovi non ignorati compresi), sulla branch della cartella in cui l'agente lavora. Il messaggio è fisso e senza costo: «Studio · ‹macchina› · ‹titolo della chat›». Così il lavoro viaggia da solo verso l'altra macchina (R-MI-26) e si unisce in automatico (R-MI-61). Le modifiche fatte a mano restano non committate. Non si committa a turno interrotto da un errore di omp, durante un'unione o un rebase in corso, né nei prototipi del Laboratorio.

**Accettazione:** su Windows un agente modifica `src/a.ts` e crea `src/b.ts`; a fine turno c'è un commit con quei due file e il messaggio fisso, e il Mac avanza da solo entro un giro. Un file già modificato a mano prima del turno e non toccato dall'agente resta fuori dal commit.
**Errore da evitare:** commit di file non toccati dall'agente; commit a metà turno; commit nei progetti presenti su una sola macchina.

**Precisazione del 2026-12-30:** un file che durante il turno diventa ignorato da Git resta fuori dal commit senza fermarlo. Caso reale: `src-tauri/target-wt18` faceva fallire l'intero commit, dopo un controllo git per ogni file. Prova: test Rust `i_file_diventati_ignorati_non_fermano_il_commit`.

## R-MI-74 — «Allinea tutto» con un agente

**Fonti:** F34 (nota del 2026-11-28).

Quando la copia di questa macchina non può avanzare o unirsi da sola (conflitto di R-MI-61, commit in arrivo bloccati da modifiche non committate, modifiche non committate sulle altre copie), la striscia di R-MI-22 offre «Allinea tutto». Studio committa le modifiche in sospeso di ogni copia in linea e libera (messaggio fisso come R-MI-73), le scambia come in R-MI-26 e, se l'unione non riesce da sola, affida a un agente su questa macchina il compito già scritto: unire tutte le versioni, risolvere i conflitti, eseguire le verifiche del progetto e committare. Le altre copie avanzano poi da sole. Una copia con un agente al lavoro o spenta viene nominata e si aspetta.

**Accettazione:** Mac e Windows con modifiche non committate sullo stesso file e un commit ciascuno: dopo «Allinea tutto» e la fine del lavoro dell'agente, tutte e due le copie hanno la stessa cima, che contiene tutte le modifiche, e la cartella pulita.
**Errore da evitare:** modifiche non committate di un'altra macchina perse o sovrascritte; allineamento mentre un agente lavora in una delle cartelle.

## R-MI-75…79 — Attriti fra Windows e Mac (F35)

**Fonti:** F35, utente il 2026-12-02: «non riesco a far partire un task da windows a mac, ho impostato mac sul selettore sotto il composer, tutto fermo, premo avvia sul task in coda e non succede nulla»; «hai fatto l'anteprima ma non me l'ha aperta di default su windows sono dovuto andare dal popover del progetto ad aprire l'anteprima, in generale manca ancora tanto polish sulla questione multi-istanza». Requisiti approvati con il modulo del 2026-12-02, insieme alle decisioni D-C1…D-C6 di `docs/PLAN.md`. Indagine: `ricerca/multi-istanza/2026-12-02-*.md` (locale).

- **R-MI-75 — Un avvio remoto esegue dove arriva.** Un `run_task` ricevuto da un'altra macchina parte su quella macchina: non si rivaluta e non rimbalza. L'assegnazione esplicita resta autoritativa. Un task non assegnato avviato a mano parte sulla macchina scelta nel selettore sotto il composer per quel progetto (D-C1, utente: «il computer che ho selezionato sotto il composer nella gui»); se è spenta vale D-T1.
  **Accettazione:** da Windows, con Mac nel selettore, Avvia su un task non assegnato: parte una volta sul Mac entro pochi secondi. **Errore da evitare:** il task rimbalza fra le macchine fino alla scadenza.
- **R-MI-76 — Esiti e attese sempre visibili.** Blocco, errore, conferma e scadenza di un avvio hanno una frase con il nome della macchina, in ogni superficie della coda; nessuna attesa muta oltre il minuto.
  **Accettazione:** Mac spento durante l'avvio: Windows lo dice entro un minuto e il task resta in coda.
- **R-MI-77 — Anteprime e diagrammi nella finestra in uso.** `studio_preview` e `studio_diagram` eseguiti su una macchina si aprono nella finestra della macchina usata per ultima (nel dubbio su entrambe), sulla copia giusta del progetto, mai in un progetto locale con la stessa corsia (D-C2).
  **Accettazione:** progetto del Mac guardato da Windows: l'anteprima si apre da sola su Windows.
- **R-MI-78 — Conferme di avvio da qualunque macchina.** Le conferme di avvio (corsie occupate, file locali) pubblicate da una macchina si vedono e si rispondono dalle altre finestre desktop.
  **Accettazione:** Principale del Mac occupata, Avvia da Windows: su Windows compare la conferma con il nome del Mac.
- **R-MI-79 — Errori del collegamento tradotti.** Permessi, versione, revoca, scadenza e percorso fuori radice hanno codici stabili e frasi IT/EN con il nome della macchina; una macchina incompatibile non si presenta come spenta.
  **Accettazione:** permesso Agenti spento sul Mac, Avvia da Windows: «Sul Mac il permesso Agenti è spento», non `Permission denied: agents`.

## R-MI-80, R-MI-81 — Cambio macchina senza salti e senza secondi muti (F36)

**Fonti:** F36, utente il 2026-12-03: «quando seleziono la macchina diversa da sotto il composer cambia la larghezza delle colonne come fossero due progetti diversi con dimensioni diverse»; «premo per selezionare l'altra macchina e non succede niente, sta qualche secondo lì e poi si carica l'altra macchina [...] voglio animazioni, indicazioni, anche robe un po' overdrive tipo un'animazione pixelata ascii stile sito di studio con i due computer e un flusso da uno all'altro». Scelte con il modulo dello stesso giorno: misure condivise fra le copie; velo a tutto schermo sopra le colonne (direzione A).

**Aggiornamento 2026-12-30:** su richiesta dell'utente («spostiamo la grafica del passaggio di macchina per i progetti multiistanza da essere sopra l'intera finestra ad essere dentro la gui»; «intera gui ma con ... glass qualcosa per vedere il sotto») e con la tavola «Passaggio di macchina» V4 approvata, il velo non è più a tutto schermo: vive nel corpo della colonna destra, sotto le schede Terminale · GUI, come vetro leggero. Sostituisce «velo a tutto schermo sopra le colonne (direzione A)»; il resto di R-MI-81 resta.

- **R-MI-80 — Le copie di un progetto hanno una misura sola delle colonne.** Ridimensionare barra laterale o editor vale per tutte le copie dello stesso progetto; passando a un'altra copia le colonne restano dove sono. Le misure salvate prima, diverse per copia, si allineano a quelle della copia da cui si parte.
  **Accettazione:** editor largo 700 px sul Mac, passaggio a Windows dall'indicatore: l'editor resta largo 700 px. **Errore da evitare:** colonne che saltano al cambio di macchina.
**Aggiornamento utente 2026-12-12:** «simile al pi del sito, non generici computer ascii». Sostituisce la rappresentazione dei due computer di F36, non il flusso né le informazioni del passaggio.

- **R-MI-81 — Il passaggio fra macchine si vede.** Dal clic sull'indicatore (o `Ctrl+Alt+↑/↓`) un velo copre il corpo della colonna destra, sotto le schede Terminale · GUI, con il π del sito, il flusso fra origine e destinazione e la fase in corso (controllo, allineamento, modifiche portate, apertura, ripresa della chat), con i secondi dopo i primi tre. Il velo si toglie quando la scheda dello spostamento chiede una decisione o mostra un blocco, resta almeno 0,9 s e si scioglie a celle quando la copia di arrivo è pronta. Uno spostamento prenotato che parte a fine turno ha lo stesso velo. Con movimento ridotto la scena è ferma. Il velo è un vetro leggero: fondo `--bg-base` al 32%, alone ocra all'8%, sfocatura 6 px del contenuto della GUI; niente grana, dither o bordi ASCII. Non copre barra progetti, corsie, colonne File ed Editor, testata delle schede né barra di stato. Intensità unica Leggero; scena, fasi, tempi e stati restano quelli approvati il 2026-12-03.
  **Testo del 2026-12-03, superato il 2026-12-30:** «un velo copre le colonne» (direzione A, velo a tutto schermo sopra le colonne). Sostituito con la tavola V4 approvata dall'utente; specifica in Studio Design `passaggio-di-macchina@V4`, 23 righe (`S-01…S-23`), approvata il 2026-12-30.

  **Accettazione:** chat vuota, clic su un'altra macchina: il velo compare subito e si scioglie con la sessione di arrivo pronta. **Errore da evitare:** clic senza nessuna risposta visiva; velo sopra una scheda che aspetta l'utente.

  **Prova parziale 2026-12-12:** Vite/WebKit, componente con eventi di passaggio locali. Visibili π, rotta, cinque fasi e secondi; canvas fermo a movimento ridotto e durante una decisione, puntatore libero, velo rimosso alla fine. Catture locali `ricerca/transit-20261212-{dark,light}.webp`. Resta la prova tra due macchine reali.

  **Stato 2026-12-30:** specifica V4 approvata (`dbc4018`) e implementata in `MachineTransitVeil.svelte` e `+page.svelte`; smoke Vite/WebKit superato. Resta la prova tra due macchine reali.

## R-MI-82…90 — Nessun tempo morto fra macchine (F37)

**Fonti:** F37, utente il 2026-12-03: «voglio che fai più analisi e ricerche sui tempi morti dove l'utente preme qualcosa o fa qualche azione e non c'è feedback, di solito sono azioni legate alla multi-istanza perché la connessione tra due macchine è quello che fa passare più tempo». Ondate 1–5 scelte con il modulo dello stesso giorno; requisiti scritti prima del codice e approvati con il modulo successivo, insieme alle decisioni D-TM1…D-TM4 di `docs/PLAN.md`. Indagine: `ricerca/multi-istanza/2026-12-03-tempi-morti.md` (locale). Misura: apertura di una sessione sul PC ~0,5 s da sola, 2,5–8,7 s all'avvio con una decina insieme.

- **R-MI-82 — I tempi fra macchine si misurano.** Ogni comando fra macchine lascia nel registro dei tempi di entrambe macchina, comando, durata ed esito; sull'host anche l'attesa prima dell'esecuzione.
  **Accettazione:** apertura di una sessione sul PC dal Mac: una riga sul Mac con il tempo totale, una sul PC con attesa ed esecuzione. **Errore da evitare:** tempi stimati invece che misurati.
- **R-MI-83 — Nessuna attesa senza limite.** Una lettura dall'altra macchina che non risponde si ferma entro 15 s con «‹macchina› non risponde» e «Riprova»; un'azione lunga dopo 5 s dice che è ancora in corso e dove.
  **Accettazione:** PC sospeso, apertura del pannello Git di una sua copia: entro 15 s il messaggio con il nome del PC. **Errore da evitare:** un clic appeso per minuti.
- **R-MI-84 — Si vede chi si sta aspettando.** Oltre 400 ms di attesa su un'altra macchina il chip «Macchine» lo segnala; al passaggio dice macchina, numero di richieste e da quanto aspetta la più vecchia.
  **Accettazione:** avvio di un task sul PC: il chip pulsa finché il PC risponde. **Errore da evitare:** indicatore che lampeggia per chiamate istantanee.
- **R-MI-85 — Un solo modo di passare a un'altra copia.** «Nuove chat su», la scheda di una corsia che vive sull'altra copia, la ripresa dallo storico di una sessione nata altrove e «Già aperto» si comportano come l'indicatore sotto il composer: velo del passaggio, modifiche non committate portate (R-MI-63), arrivo quando la sessione è pronta.
  **Accettazione:** due file modificati sul Mac, «Nuove chat su PC» dal pannello del progetto: velo, file portati sul PC. **Errore da evitare:** cambio di copia che lascia indietro le modifiche o la chat vuota senza segno.
- **R-MI-86 — La chat dice quando si sta aprendo.** Se la sessione della corsia mostrata non è pronta dopo 250 ms, la colonna chat dice «Apro la sessione su ‹macchina›» con i secondi dopo i primi tre; si può scrivere e il messaggio parte quando la sessione è pronta. Vale per tessere, corsie e Terminale ↔ Chat.
  **Accettazione:** clic sulla tessera di un progetto del PC: la colonna chat mostra l'apertura e poi la conversazione. **Errore da evitare:** colonna chat vuota senza spiegazione.
- **R-MI-87 — Nessuno stato vuoto prima dei dati.** Finché un dato dell'altra macchina non è arrivato le superfici mostrano «in lettura» e l'ultimo dato noto della sessione di Studio, mai lo stato vuoto: pannello Git, menu del modello, progetti delle altre macchine nel selettore, striscia delle copie.
  **Accettazione:** pannello Git di una copia del PC con file modificati: mai «Albero pulito» prima dell'elenco. **Errore da evitare:** «Nessun modello trovato» mentre l'elenco è in viaggio.
- **R-MI-88 — Ogni azione dice che è partita, dove è partita.** Entro 100 ms dal clic l'elemento cliccato mostra lo stato in corso fino all'esito, anche se la finestra da cui è partito si chiude: avvio di task sull'altra macchina, apertura e chiusura di progetti, file, branch, corsie, conferme, aggiornamenti delle altre macchine, impostazioni dei dispositivi, salvataggio e Push. Un secondo clic durante l'attesa non ripete l'azione.
  **Accettazione:** «Avvia» dall'editor di un task assegnato al PC: resta la riga «Avvio su PC…» fino all'esito. **Errore da evitare:** azione partita senza traccia o ripetuta da un doppio clic.
- **R-MI-89 — I gesti passano davanti al traffico di fondo.** Sull'altra macchina le richieste nate da un gesto non aspettano dietro a sincronizzazioni, quota e controlli periodici; mentre un gesto aspetta, i giri di fondo verso quella macchina si fermano.
  **Accettazione:** clic durante un giro di sincronizzazione grande: tempo del comando vicino a quello senza sincronizzazione (misurato con R-MI-82). **Errore da evitare:** gesto in coda dietro al polling.
- **R-MI-90 — Macchina spenta riconosciuta in pochi secondi, ritorno immediato.** Se un gesto non riceve risposta per 3 s Studio verifica subito il collegamento e, se l'altra macchina non risponde, la segna non raggiungibile entro pochi secondi; al risveglio, al cambio di rete o al ritorno della finestra in primo piano la riconnessione parte subito.
  **Accettazione:** PC sospeso mentre si guarda un suo progetto: entro ~6 s dal primo clic il PC risulta non raggiungibile; al risveglio del Mac il primo clic funziona. **Errore da evitare:** 30–60 s di chip verde con comandi persi.

## R-MI-91 — Riprendere il lavoro remoto all'avvio

**Fonte:** utente, 2026-12-15: «se quel progetto su un'altra macchina ha una sessione in corso si aprisse di nuovo quella sessione in corso», «sul mac sta lavorando su questo progetto, lo apro!».

**Scenario:** aprire Studio su Windows con lo stesso progetto al lavoro sul Mac. Anche se il riepilogo arriva dopo il ripristino locale, Studio indica macchina e progetto e mostra la corsia in corso o in attesa di risposta. Non trasferisce la sessione né le modifiche locali. Nessun salto per dati in cache o dopo che l'utente ha iniziato a lavorare qui.

## R-MI-92 — La bozza del task e la scelta del modello non si perdono sotto sync

**Fonte:** utente, 2026-12-15: «Durante scrittura task e scelta modello Studio cambia il modello o chiude schermata».

**Scenario:** su un progetto condiviso o su una copia remota, aprire il TaskEditor e scrivere il prompt mentre si sceglie un modello. Un aggiornamento legittimo che arriva dall'altra copia, una rilettura del file o il primo riepilogo dell'host non chiude l'editor, non azzera il testo, non riporta il modello al default del ruolo e non fa sparire il task appena creato. I campi non modificati qui recepiscono l'aggiornamento esterno; i gruppi in modifica restano locali finché non si salvano. Le scritture, il titolo e le transizioni colpiscono solo la copia con lo stesso percorso e id; le cancellazioni esterne e dell'host restano autoritative e una rimozione remota non risorge. La prova reale con due installazioni resta da fare.

## R-MI-93 — Considerare la striscia delle copie solo a sessioni ferme

**Fonte:** F38, utente del 2026-12-18: «quella striscia deve comparire solo se il progetto è in uso e sta lavorando da un altro computer, o tipo è stato lavorato da un altro computer. Supponiamo io faccio sempre i lavori sul Mac, apro Studio su Windows, apro il progetto. Per un attimo mi dice che le copie divergono. Poi però parte il sync di git automatico, quindi quella striscia lì non ha senso che compaia. Compare poi mentre la gente sta lavorando […] stai modificando i file, mi sembra ovvio. In quei casi non dovrebbe comparire. Dovrebbe comparire solo se, finita la sessione, non faccio un commit e inizio una nuova sessione».

**Modifica:** R-MI-22 (visibilità della striscia sopra il composer); precisa R-MI-87 per il controllo iniziale.

**Stato:** attivo, approvato il 2026-12-18.

**Regola:** la striscia di R-MI-22:

1. non compare mai durante la finestra iniziale in cui il sync automatico è in corso o pendente (prima che il primo confronto con ogni copia in linea sia concluso);
2. non compare mai mentre una sessione sta lavorando o aspetta una risposta su una qualunque copia del progetto, perché le modifiche in corso sono attese;
3. compare a sessioni ferme per una divergenza reale che il sync non può risolvere da solo (commit propri su entrambe, conflitto, maiuscole, copie in attesa di aggiornamento);
4. per le sole modifiche non committate lasciate da una sessione finita su una copia, compare quando si avvia una nuova sessione (chat nuova e vuota).

L'esito esplicito di «Allinea tutto» (R-MI-74) resta visibile anche mentre l'agente avviato dal giro lavora: è la risposta a un'azione dell'utente.

**Scenario:** lavoro sul Mac; su Windows apro Studio e il progetto: durante il sync iniziale la striscia non lampeggia. Se sul Mac una sessione sta ancora modificando file, su Windows non compare. Finita la sessione sul Mac senza commit, aprendo una nuova chat su Windows compare l'avviso delle modifiche non committate; se invece emergono commit divergenti o un conflitto, la striscia compare appena le sessioni sono ferme, con «Risolvi» o «Allinea tutto».

**Accettazione:** i casi puri in `test/project-copies.test.ts` (sync pendente, sessione al lavoro, divergenza vera a sessioni ferme, modifiche non committate solo in sessione nuova, passaggio da occupato a fermo) superano; prova con due macchine reali da fare.

## R-MI-94 — Una sola esecuzione per progetto e ramo

**Fonte e stato:** attivo, approvato il 2026-12-21 (S69, M777): «Deve esserci un'unica esecuzione per ramo per progetto. […] posso avere più rami in esecuzione dello stesso progetto su macchine diverse». Precisa R-MI-07, 18, 41 e 91.

**Scenario:** il Mac lavora su `main`. Aprendo `main` dello stesso progetto da Windows o da altre tre postazioni, anche con copie locali, tutte seguono la stessa chat attiva. Chi ha i permessi può intervenire senza passarsi il controllo. Nessuna postazione può avviare un secondo agente sullo stesso ramo. Windows può lavorare su un altro ramo in parallelo.

**Eccezione approvata il 2026-12-21 (S69, scelta «Consentire di forzare l’avvio dopo un avviso»):** se Windows perde il collegamento con il Mac che lavorava su `main`, non considera il ramo libero. Solo dopo un avviso sul rischio di due agenti attivi sullo stesso ramo e una conferma esplicita Windows può avviare il lavoro locale. Nessuna forzatura automatica o con attività remota confermata.

**Verifica 2026-12-21:** parziale, per lettura. `src-tauri/src/rpc/mod.rs` (`SessionIdentity`, `AdoptionKey`) documenta il riuso sullo stesso host, non dimostra l'esclusione fra copie distinte. PC irraggiungibile: non provati riaggancio, avvii simultanei sullo stesso ramo, parallelismo su rami diversi e disconnessione con annullamento o conferma della forzatura.

**Prova automatizzata 2026-12-21 (S69):** 3 test Rust `rpc::tests` superati: `due_finestre_condividono_la_stessa_chat_e_la_chiusura_di_una_non_ferma_l_altra`, `la_finestra_ricaricata_ritrova_la_sessione_in_corso`, `riaggancio_remoto_rifiuta_id_scaduto_o_di_altra_corsia_e_ripete_ready`. Superati 146 smoke in `agent-session-recovery`, `project-copies`, `lane-activity`, `auto-dispatch-owner`, `auto-dispatch-stability` e `frontend-auto-dispatch`. I test Rust usano un unico gestore dei processi: non provano l'esclusione fra due copie autonome. Windows non raggiungibile per la prova nativa.

## R-MI-95 — Recuperare la conferma di un invio senza ripeterlo

**Fonte e stato:** attivo, scelta del 2026-12-21 (S70, C22 e M135): «Anche un registro di ricevute sull’altra macchina, da interrogare al rientro». Priorità alle interruzioni brevi: «difficile che lavoro su studio se non ho internet». Non è una modalità di lavoro offline.

**Scenario:** Windows invia un messaggio al Mac. Il Mac registra la conferma di ammissione di omp correlata a quell’invio. Se Windows perde la risposta, mostra «Esito da verificare» e consulta il Mac al ritorno del collegamento, anche dopo un riavvio. La conferma significa preso in carico, non lavoro terminato. Una bolla, il testo identico o il solo arrivo al Mac non provano l’ammissione. Se manca la ricevuta, non dedurre un rifiuto e non reinviare. Consentire di tornare alla chat e recuperare manualmente la bozza. I task mantengono le proprie ricevute. Nessuna modifica a omp.

**Accettazione da provare:** interruzione certa prima della spedizione → non inviato; conferma salvata sul Mac ma risposta persa → una sola presa in carico anche dopo riavvio; interruzione fra ammissione e registrazione → esito incerto senza ripetizione; due testi uguali inviati volontariamente → due identificativi distinti. Verificare separatamente il recupero dei task con la stessa `deliveryId`.

**Conservazione approvata il 2026-12-21:** «Fino a 24 ore per bozza e ricevuta». Sulla macchina di esecuzione solo identificativo, destinazione, ora ed esito, senza testo né immagini. Sulla macchina di invio bozza con allegati recuperabile dopo il riavvio, eliminata alla conferma, allo scarto o alla scadenza. Provare tutti e tre i casi; la scadenza non prova il mancato invio.

**Riscontro 2026-12-21:** sola lettura di `src/lib/agent/client.ts` (richieste in memoria), `src/lib/agent/session.svelte.ts` (conferma e percorso di errore) e `src/lib/stores/tasks.svelte.ts` (ricevute dei task). Nessuna prova di consegna eseguita.

## Piano Postazioni e Remote — S69–S75

**Fonte:** questionario unico approvato il 2026-12-21, risposte 1–20. Ordine scelto alla domanda 20. I passi seguenti descrivono requisiti e prove da eseguire, non risultati. Per ogni passo verificare prima la copertura esistente. Per le prove tra macchine usare un progetto di prova, non le sessioni di lavoro.

1. **S69 / R-MI-94** (Q1). Verificare che il riaggancio alla chat attiva e l'esclusione degli avvii valgano anche tra copie distinte, inclusi due avvii simultanei e la coda. Dopo una forzatura, se al rientro risultano due lavori attivi, bloccare nuovi avvii sul ramo, distinguere i due lavori e far scegliere quale proseguire. Nessun arresto o unione automatici. Provare anche un ramo diverso che continua a lavorare.
2. **S70 / R-MI-95** (Q2). Stato incerto e bozza visibili solo sulla postazione di invio. Sul Mac che esegue si vede il lavoro accettato, non i tentativi in sospeso. Eseguire i casi di ammissione, interruzione, riavvio e scadenza descritti sopra.
3. **S71 / R-MI-96** (Q3–5; precisa IMP-011 e R-MI-77). «Fissa» manuale per ramo e finestra, fino allo sblocco o alla chiusura della finestra, anche dopo un cambio di ramo o una breve disconnessione. Continuare a ricevere gli eventi senza spostare la colonna locale o l'altra postazione. Mostrare titolo dell'ultima anteprima e conteggio, precedenti in chat. Apertura singola senza sblocco oppure ripresa automatica esplicita. Stesso indicatore della macchina in tessera, chat, tracce, artefatti e diff solo se l'origine è nota. Prova: leggere `build.log` su Windows durante due arrivi dal Mac, aprirne uno, scollegarsi, tornare e sbloccare; verificare anche dati storici senza origine.
4. **S72 / R-MI-97** (Q6–7). Confrontare in sola lettura due file autorizzati su disco, anche non committati, senza cambio macchina né sincronizzazione. Stesso progetto, ramo e percorso relativo univoco; scelta esplicita delle versioni se cambiano ramo o maiuscole ambigue. Segnalare modifiche non salvate quando note senza leggere i buffer; distinguere assenza e accesso negato. Provare `app.css` diverse, copia mancante, nomi ambigui e permessi insufficienti.
5. **S72 / R-MI-98** (Q8–10). Copia dei contenuti all'invio, massimo 25 MB complessivi, scadenza 30 minuti. Confermare macchina e contenuti; il destinatario sceglie se ritirare, salvare o allegare. Nessuna scrittura automatica nel repository, sovrascrittura o allegato implicito dal badge progetto. Provare file, ritaglio di testo e foto, modifica dell'originale, annullamento, limite esatto, superamento e scadenza.
6. **S73 / R-REM-37…39** (Q11–14). Passaggio al telefono, avvisi e cattura secondo `remote-mobile.md`. Provare separatamente i permessi di ciascun dispositivo e la chiusura di una richiesta già risolta altrove.
7. **S74 / R-MI-99** (Q15–17). Consiglio solo per indisponibilità, requisito mancante o dubbio concreto; confronto su richiesta di compatibilità e versioni, senza carico né memoria. Rispettare la destinazione scelta; indicare dati non verificabili senza cambiare macchina. Diagnosi locale ordinata per problema, con prova visiva dei simboli e WebView, ipotesi distinte dai riscontri e rimedi non applicati. Percorsi degli strumenti solo in locale. Anteprima del rapporto prima della copia, senza credenziali, valori privati o percorsi personali. Provare un lavoro Windows con PC offline e Mac incompatibile, poi il rientro del PC e un font mancante.
8. **S75 / R-MI-100** (Q18–19). Cercare solo tra cartelle note e radici indicate. Confrontare identità locale, repository, ramo e commit: lo stesso origin da solo non identifica il clone. Sempre anteprima e conferma, anche per un candidato unico. Selezione separata di tessera, collegamenti allo storico e riferimenti alla coda locale. Task recuperati fermi fino alla riattivazione esplicita. Annulla ripristina i collegamenti senza cancellare lavoro successivo. Provare due cloni, cambio volume, macchina assente e annullamento: nessuna modifica al repository, alle sessioni omp o alla macchina assente.

### Verifiche del 2026-12-21 — S69–S75

Implementati, non chiusi sul percorso fisico: PC Windows irraggiungibile. Le prove con registri e IPC simulati non dimostrano l'esecuzione tra postazioni reali.

- **R-MI-94:** `execution-guard.test.ts` e `link::guard` superati: contesa simultanea, rami distinti, coda, annullamento e conferma offline, scelta al rientro. Da verificare la stessa chat tra copie autonome.
- **R-MI-95:** `chat-receipts*.test.ts`, `chat_receipts` e `tasks-store.test.ts` superati: esito incerto, riavvio del deposito, conferma senza reinvio, messaggi uguali, allegati, scarto e scadenza. Da provare la perdita di connessione durante una consegna reale.
- **R-MI-96:** `local-view-pin.test.ts` e `remote-surface-events.test.ts` superati. WebKit con IPC simulato: due arrivi, apertura della seconda anteprima, prima ancora disponibile, ripresa automatica. Da provare con `build.log` e riconnessione.
- **R-MI-97–98:** `copy-compare.test.ts`, `tray.test.ts`, `copy_compare` e `tray` superati: maiuscole, assenza e accesso negato, contenuti copiati, annullamento, soglia e scadenza, nessuna sovrascrittura. Da provare confronto, ritiro e allegato su due computer.
- **R-MI-99:** `workstation.test.ts` e `workstation` superati. WebKit con IPC simulato: Mac incompatibile, suggerimento del PC, terza macchina irraggiungibile, diagnosi del font mancante, rapporto senza percorsi. Da verificare il rientro del PC reale.
- **R-MI-100:** `project-relink.test.ts` e `projects::relink` superati. WebKit con IPC simulato: due candidati, primo commit diverso non selezionabile, anteprima con tre scelte prima della conferma. Da provare cambio volume e annullamento sul percorso nativo.
- **R-REM-37–39:** prove distinte nel registro `remote-mobile.md`.

## Correzioni del 2026-11-20 (revisione del codice)

Revisione per lettura del codice di tutta la funzione (rapporto della sessione, 25 voci) e correzione in un unico lavoro, su richiesta dell'utente del 2026-11-20: «ok parti dalla risoluzione dei bug, elenco completo». Nessun requisito cambia: le correzioni riportano il codice ai requisiti esistenti. Nessuna prova con due macchine reali.

| Voce | Requisito | Difetto | Correzione | Prova |
|---|---|---|---|---|
| C1 | R-MI-12 | Task cancellati o avviati tornavano in coda dalla copia dell'altra macchina; l'auto-avvio poteva rilanciarli | Rimozioni con istante che viaggiano con la coda (`queueReplication.ts`, `removed` nello store globale), anche quelle fatte da fuori (tool di omp, Companion) | `test/queue-replication.test.ts` |
| C2, C3 | R-MI-12, R-MI-13 | «Vince l'ultima modifica» e copia in uso decise da `Date.now()` di macchine diverse | `logicalClock.ts`: ogni istante supera quelli già visti, locali o remoti | `test/queue-replication.test.ts` (orologio) |
| A4, M8 | R-MI-13, F20 | Auto-avvio acceso su due macchine dopo un comando perso; interruttore remoto che tornava indietro | Istante dell'interruttore (`autoDispatchAt`); vince l'accensione più recente e ogni macchina spegne da sé la propria copia; riepiloghi più vecchi della scelta ignorati | `test/auto-dispatch-owner.test.ts` |
| — | R-MI-12 | Code rilette solo all'apertura del progetto | Rilettura e rinvio a ogni cambio delle copie in linea | `npm run check`, smoke |
| A1, A2 | R-MI-27, R-MI-28 | Controllo «cartella occupata» solo dalla finestra, prima del giro di rete | Il backend controlla il turno in corso della sessione RPC (`SessionHub::is_running`, `rpc::turn_running_in`) subito prima di muovere la cartella; non il lock interattivo, che dura quanto la sessione e avrebbe bloccato R-MI-27 per sempre | `rpc::hub` test del turno; `github::copies` |
| A3, B2 | R-MI-28 | Ricezione dell'istantanea non ripetibile, applicazione a metà | Ricezione idempotente (`refs/studio/wip-applied/<id>`), ripristino solo se l'applicazione era partita, nuovi tentativi dalla finestra, avviso quando la partenza non conferma la pulizia; verifica che il commit ricevuto sia quello del ref | `github::copies` (idempotenza, file dell'utente intatti) |
| A6 | R-MI-09, R-MI-26 | La sola Lettura scaricava le modifiche non committate | `copy_wip_bundle` con permesso File e Git; `copy_sync_bundle` solo branch | `github::copies`, `acl-coverage` |
| A5, M11 | R-MI-09 | Confinamento solo con tutti gli ambiti spenti; `write_queue` scriveva ovunque | Vedi riga R-MI-09 sopra | `link::catalog`, `link::` |
| M1 | R-MI-10 | A versione diversa i progetti sparivano dalla barra | Snapshot ridotto dall'host, tessere ricostruite nella finestra (`expandReducedSnapshot`) | `link::host` |
| M2–M7 | R-MI-26, R-MI-27, R-MI-28 | HEAD staccato, repo shallow o senza commit, stash dell'utente usato per la partenza, CRLF/filemode, chiave macchina collassata, `SyncGuard` sulla stringa | Worktree staccato blocca l'avanzamento («detached» nel pannello); root commit ignorato sui repo shallow; partenza ripulita dal ref senza stash; `core.autocrlf`/`core.filemode` fissati per processo; id macchina intero; guardia sul percorso canonico | `github::copies`, `github::sync` |
| M9 | R-MI-22, R-MI-27 | «≠» e «da aggiornare» accesi con la macchina spenta | Esiti delle macchine non raggiungibili ignorati; giro immediato al ritorno | `npm run check` |
| B1, B3 | R-MI-11, R-MI-26 | Frame scartati in silenzio; pacchetti grandi oltre i 300 s | `Resync` che fa riagganciare da capo; 900 s per i pacchetti | `link::streams` |
| Battito | R-MI-11 | `Ping` mai inviato | Battito ogni 10 s, tre fallimenti di fila chiudono la connessione | `link::` |

Verifiche eseguite il 2026-11-20: `cargo test --lib` 558 passati, `cargo clippy --lib --tests -D warnings` pulito, `npm run check` 0 errori, `npm run check:commands` allineato, `npm test` 1566 passati. Rimandato con motivo: collisione di branch che differiscono solo per maiuscole su filesystem che non le distinguono (M6, seconda parte), da decidere con l'utente.

## Correzioni del 2026-11-24 (revisione del codice, F32)

Revisione per lettura del codice e dei log reali del Mac del 2026-11-24 (registro `link-audit.jsonl`, `studio.log`). Le correzioni riportano il codice ai requisiti; le regole nuove sono R-MI-57…66.

| Voce | Requisito | Difetto | Correzione | Prova |
|---|---|---|---|---|
| D1 | R-MI-27, R-MI-14 | Una corsia aperta e ferma sull'altra macchina contava come occupata (`laneBusyRemotely` vale per la sola presenza) e bloccava avanzamento e cambio di macchina | `busyPaths` usa il lavoro vero (`laneWorkingRemotely`); la presenza resta solo per la coda; il collegamento chiuso stacca le viste del peer (`Activity::detach_peer`) | `test/copy-busy.test.ts`, test Rust `link::activity` |
| D2 | R-MI-27, R-MI-14 | `busyPaths` partiva dai file non salvati di tutti i progetti e dalla radice del progetto per qualunque sessione al lavoro | Solo le cartelle di questo progetto, solo la cartella della sessione che lavora | `test/copy-busy.test.ts` |
| D3 | R-MI-14 | Anche una chat vuota passava dallo spostamento completo e falliva con «Le copie non sono sullo stesso commit» se la partenza era indietro | R-MI-62 | `test/machine-switch.test.ts` |
| D4 | R-MI-48 | Il diario divergente aspettava per sempre la macchina con id minore; il commit di unione non era identico fra macchine (date correnti) | R-MI-61: commit deterministico con date fisse, unisce chiunque | test Rust `github::copies` (stesso hash da due repository) |
| D5 | R-MI-10 | «Su X c'è Studio Y, diverso da qui» per due Nightly della stessa base, con il collegamento pieno | R-MI-64 | `test/peer-update.test.ts` |
| D6 | R-MI-11 | All'avvio le sessioni dei progetti dell'altra macchina si aprivano prima del collegamento e fallivano (`rpc_open … machine_unreachable`, rejection non gestite nel log) | `open()` aspetta il primo stato dell'host (`linkStore.whenResponded`); le macchine spente non si aprono e si riaprono al ritorno in linea | `npm run check`; scenario reale da provare |
| D7 | R-MI-15 | Coda remota «in attesa di conferma» senza nuovi tentativi se l'host non risponde | Nuovi tentativi 2 s→60 s mentre la macchina è in linea, subito al suo ritorno | `test/remote-queue.test.ts` |
| D8 | R-MI-49 | Punto verde «in linea» prima che l'altra macchina abbia risposto | Stato `waiting` fino al primo stato dell'host | `test/machine-status.test.ts` |

Verifiche eseguite il 2026-11-24 sull'intero lavoro: `cargo test --lib` 618 passati, `cargo clippy --lib --tests -D warnings` pulito, `npm run check` 0 errori, `npm test` 1694 passati, `npm run check:commands` allineato. Nessuna prova con due macchine reali.

## Correzioni del 2026-11-28 (polish di stabilità)

Revisione di tutto il codice in 14 fette con i log reali del Mac (24–28/11) e il bundle di omp 19.2.1, su richiesta dell'utente del 2026-11-28 («trovo tutto molto più instabile di prima»), piano approvato nello stesso giorno (`ricerca/polish-2026-11-28/PIANO.md`, locale). Le regole nuove sono R-MI-71…74; le voci qui sotto riportano il codice ai requisiti esistenti senza cambiarli.

| Voce | Requisito | Difetto | Correzione | Prova |
|---|---|---|---|---|
| P1 | R-MI-67, R-MI-49 | `link:status` emesso ogni 5 s anche senza cambiamenti: 22.348 `get_omp_version` in 30 h, il 99% del log | Emissione solo a stato cambiato; `linkStore.apply` campo per campo, effetti su chiavi derivate; versione di omp al rientro, al cambio e ogni 10 min, una richiesta in volo per macchina (`peerVersionCadence.ts`) | `test/peer-version-cadence.test.ts` |
| P2 | R-MI-57, R-MI-26 | Cime delle copie lette ogni 10 s con `git_upstream_status` (4 git per chiamata); avanzamento fallito ripetuto ogni minuto con `git add -A` | `copy_sync_heads` ogni 10 s, stato completo solo a cima cambiata; cache dell'identità del repository; esito negativo ricordato finché nulla cambia; `GIT_OPTIONAL_LOCKS=0` sulle letture | test Rust `github::copies`, `github::sync` |
| P3 | R-MI-58 | «sync already running» come errore: il fast-forward da origin falliva e si annunciava «N commit da scaricare» | Esito neutro `skipped: "busy"`; il fast-forward aspetta la fine del giro delle copie (`copyRound.ts`) | `test/copy-round.test.ts` |
| P4 | R-MI-22, R-MI-27 | Storie senza antenato comune: la branch non in uso veniva spostata con `update-ref`, commit locali solo nel reflog | Stato `Diverged` con motivo `unrelated`; avanzamento di branch non in uso solo con `merge-base --is-ancestor` | test Rust `github::copies` |
| P5 | R-MI-07, R-MI-11 | Iscrizioni del collegamento vive dopo una ricarica; ripresa per solo numero di sessione (dopo un riavvio dell'host, sessione di un altro progetto); ritentativi infiniti su sessione sparita | `detach_window` al caricamento della pagina; riaggancio per identità con id d'istanza dell'host; `studio_exit` sintetico su rifiuto, attesa crescente fino a 30 s se irraggiungibile | test Rust `link::streams` |
| P6 | R-MI-11 | Progressi di tool e subagenti da 20–28 KB a ~4 al secondo: backlog di ripresa di ~30 s | Accorpamento per chiave entro 200 ms nell'hub (`ProgressCoalescer`) | test Rust `rpc` |
| P7 | R-MI-11 | Avvio: cache dei riepiloghi applicata prima dello stato del collegamento, raffica di `machine_unreachable` | `refresh()` prima della cache, `markResponded` solo per macchine in linea, tessere rilette dopo una lettura fallita | `npm run check`; scenario reale da provare |
| P8 | R-MI-06 | Laboratorio di un progetto remoto eseguito sul Mac con il percorso di Windows | `labApiFor(backend)` con l'instradamento della tessera, `lab://changed` instradato, radice dei prototipi ammessa ai soli comandi `lab_*` dei peer confinati | test Rust `link::access` |
| P9 | R-MI-15 | Coda verso un progetto non più pubblicato dall'host rifiutata a ogni tentativo | Coda «orfana» con stato visibile (`remoteQueue.ts`), `read_queue`/`write_queue` anche per `projectId` noto | `test/remote-queue.test.ts` |
| P10 | R-MI-51, IMP-008, IMP-006 | Avvisi persi dietro una caduta urgente, caduta che bloccava la coda, unione con due avvisi, riscontri Git/file sotto ogni progetto della macchina | Coda con tono, caduta in uno spazio separato, un avviso per unione (D4), `projectId` nei riscontri | `test/machine-alerts.test.ts`, `test/machine-alert-feed.test.ts`, `test/machine-feedback.test.ts` |
| P11 | R-MI-38, R-MI-64 | Aggiornamento remoto fermo in `installing` se Studio non si riavviava; badge «si riavvierà appena libero» cancellato dal controllo aggiornamenti | Fasi terminali `manual`/`cancelled` e nuovo tentativo; avviso remoto in uno spazio proprio | `npm run check` |
| P12 | R-MI-62, R-MI-63, R-MI-14 | Doppio clic su corsia, prenotazione che spostava un'altra chat, avvisi senza scadenza, corsia rimasta in GUI dopo un cambio fallito | Chiave per corsia, prenotazione legata al `sessionId`, scadenze, ripristino della superficie | `test/agent-session-recovery.test.ts` |
| P13 | R-MI-39 | Ogni lettura di un peer scritta a INFO e ogni `rpc_send` nel registro delle azioni | INFO solo per comandi che cambiano qualcosa più riepilogo ogni 10 min; registro solo per prompt, steer, follow-up, abort e risposte | test Rust `link::audit` |
| P14 | R-MI-36 | «Esegui su macchina» appeso se un nipote ereditava le pipe; job finiti mai potati | Lettori con scadenza dopo l'uscita, kill del gruppo, potatura | test Rust `link::exec` |
| P15 | R-MI-34, R-MI-43 | Portachiavi letto in modo sincrono a ogni comando dopo un errore | Lettura fuori dal worker, errore memorizzato con attesa crescente | `cargo test --lib` |

Verifiche eseguite il 2026-11-28 sull'intero lavoro, dopo l'ultima modifica al codice: `cargo test --lib` 660 passati (0 falliti), `cargo clippy --lib --tests -- -D warnings` pulito, `npm run check` 0 errori, `npm test` 1817 passati, `npm run check:commands` allineato. Nessuna prova con due macchine reali: restano da eseguire gli scenari di accettazione di R-MI-71…74 e le verifiche di `docs/PLAN.md` («Polish di stabilità dopo la multi-istanza»).

## Correzioni del 2026-11-28 (review completa pre-1.11.0)

Review di `v1.10.0..HEAD` in 7 fette e piano approvato lo stesso giorno («prepara un piano completo per implementare tutti questi fix», decisioni D1–D8 nel modulo della sessione; `ricerca/review-1.11/PIANO.md`, locale; sintesi in `docs/PLAN.md`). Le voci riportano il codice ai requisiti esistenti senza cambiarli; RV-F6 (code per macchina+percorso) è rimandato a 1.11.1 (D6).

| Voce | Requisito | Difetto | Correzione | Prova |
|---|---|---|---|---|
| RV-G1, G2 | R-MI-26, R-MI-28, R-MI-47, R-MI-71, R-MI-73 | `core.autocrlf=false` forzato: su Windows con `autocrlf=true` (PIE-CN-LTC13) istantanee sempre sporche, pull bloccate, commit con blob CRLF | Configurazione dell'utente (D1); indice temporaneo copiato da quello vero | test Rust `github::` (CRLF, 7 casi); Windows reale da provare |
| RV-G3 | R-MI-71 | Pull durante un merge in corso: `merge --abort` cancellava il merge dell'utente | Rifiuto con operazione in corso; abort solo di ciò che crea la pull | `test_pull_durante_un_merge_in_corso_rifiuta_e_lascia_il_merge` |
| RV-G4 | R-MI-71 | Modifiche solo in un commit senza ref durante la pull; pull senza scadenza | `refs/studio/pending-restore/*`, scadenza 10 min, recupero all'avvio (D3) | test `github::restore`, `test_la_pull_che_non_risponde_scade_e_ripristina` |
| RV-G5…G7, G12 | R-MI-73, R-MI-74 | `git mv`/`git rm` esclusi; hook e firma senza scadenza; lavoro di un'altra chat nel commit; percorsi letti come glob | Percorsi in HEAD, `--no-verify` senza firma (D2), turno altrui → `busy`, pathspec letterali | test Rust `github::turn_commit` |
| RV-G8, G10 | R-MI-27, R-MI-28 | Guardia per cartella; WIP senza guardia; impronta del conflitto ferma | Guardia per `git-common-dir`; impronta con dimensione e mtime | `la_guardia_e_per_repository_non_per_cartella` |
| RV-F2 | R-MI-12, R-MI-45 | Due cloni locali dello stesso origin fusi in una tessera, auto-avvio spento su entrambi | Un gruppo accoglie una sola copia per macchina | `test/frontend-auto-dispatch.test.ts` |
| RV-F3, F5 | R-MI-13, R-MI-18 | Task assegnato con l'id relativo `local`; programmato avviato due volte dallo specchio | Id assoluto e migrazione; nessun candidato per le tessere remote | `test/frontend-auto-dispatch.test.ts` |
| RV-F4 | R-MI-13 | Interruttore della coda mai arrivato all'host | Logica per copia condivisa con il popover | `test/frontend-auto-dispatch.test.ts` (unità); due macchine da provare |
| RV-F7 | R-MI-15 | Uscita in attesa di rete per ogni progetto remoto | Progetti remoti saltati | solo percorso di codice |
| RV-A2, A5 | R-MI-28, R-MI-62 | Modifiche spostate e chat no quando l'export fallisce (transcript oltre 12 MB); annulla senza controllo della destinazione | Export prevalidato (`checkOnly`); su errore dopo il trasporto modifiche riportate indietro e marker `.moved` tolto; annulla rifiutato con destinazione al lavoro | `test/session-move-safety.test.ts`, `cargo test session_move::` |
| RV-L1, L3 | R-MI-09 | `get_custom_providers` restituiva le chiavi API a ogni peer; `lab_export` scriveva fuori dai progetti | Scope `agents` e redazione al confine del collegamento; `destination` confinata | test Rust `link::` |
| RV-L2 | R-MI-54 | Abbinamento LAN chiuso dopo 20 s | `PAIR_TIMEOUT` fuori dal wrapper, pulizia garantita | `a_lan_pairing_answered_after_the_connect_timeout_still_counts`; prova a 60 s da fare |
| RV-L4, L5 | R-MI-36, R-MI-37 | Artefatti di exec mai potati dopo un riavvio; omonimi sovrascritti | Pulizia all'avvio e oraria; percorso relativo conservato | test Rust `link::exec` |
| RV-L6, L7 | R-MI-07, R-MI-53 | Iscrizioni vive dopo un reload col mutex occupato; riconnessione con collegamento spento | Slot leggibile senza mutex; niente loop se spento | test Rust `link::` |
| RV-U1…U3 | R-MI-38, R-MI-68, R-MI-69 | Hash atteso unico sovrascritto da un controllo remoto; aggiornamento omp remoto mai scaduto; download durante l'installazione | Hash per URL; `changed_at` + scadenza; rifiuto con installazione in corso | test Rust `studio_updater`, `omp_ops` |
| RV-R5 | R-MI-55 | Indice della mailbox ricavabile con SHA-256 | Argon2id (D4) | test Rust `link::depot` |

Verifiche eseguite il 2026-11-28 sull'intero lavoro, dopo l'ultima modifica al codice: `npm run verify:nightly -- --full` verde (versions, icons, commands, setupFlow, types, tests, frontend, clippy, rust); `cd relay && bun test` 178 passati e `bun run check:web` pulito. Precondizione di RV-G1 verificata su PIE-CN-LTC13 (`core.autocrlf=true`, file `i/lf w/crlf`). Su PIE-CN-LTC13 `cargo test --lib -- github:: omp_ops:: session_move::`: 10 falliti su 171 al commit 649fd62c, tutti test che presupponevano LF su disco o tempi del Mac; con i repo di prova resi deterministici e due test nuovi che verificano stato e diff di git con `autocrlf=true` (3903ce7f), 173 passati e 0 falliti. Nessuna prova con due macchine reali: restano gli scenari di `docs/PLAN.md` («Correzioni pre-1.11.0»).

## Strade scartate

Confermate dall'utente il 2026-11-12 (F5):

| Strada | Motivo |
|---|---|
| Collab di omp | Una stanza per sessione, solo chat, relay non ospitabile in proprio; già scartata in `IDEAS.md` e nel Gate R44 |
| omp via SSH senza Studio | Tutto ciò che non è chat andrebbe riscritto sopra SSH; richiede una porta raggiungibile |
| Sincronizzazione continua dei file | Conflitti, file a metà, sessioni rovinate da due scrittori, percorsi non portabili. Resta scartata anche dopo F25: si sincronizzano i commit (R-MI-26) e le modifiche non committate si spostano solo su richiesta, cambiando macchina (R-MI-28) |

## Domande aperte

- **Q1 — Uso a macchina spenta.** Risolta il 2026-11-12 (F11): nessuna replica; il progetto si mostra non raggiungibile e si possono solo registrare task in coda (R-MI-11, R-MI-12, R-MI-15).
- **Q2 — Punto d'incontro.** Risolta il 2026-11-16 (F13, F15): iroh, con un `iroh-relay` ospitato dall'utente sul proprio server (R-MI-16, R-MI-17). Il relay Bun di Studio Remote resta per il telefono.
- **Q3 — Ambiti dei permessi** di R-MI-09. Risolta il 2026-11-16 (F16): Lettura (sempre), Agenti, File e Git, Terminale; tutti accesi all'abbinamento, modificabili e revocabili per macchina.
- **Q4 — Interfaccia** di abbinamento, elenco macchine e badge. Risolta il 2026-11-16 (F16): implementazione diretta con i componenti di Studio, senza anteprima.
- **Q5 — Quando due copie divergono** (R-MI-22). Risolta il 2026-11-17 nel modulo della sessione: branch diversi, commit presenti in una copia e non nell'altra, modifiche non committate su entrambe; esclusa la sola copia con modifiche non committate. **Sostituita il 2026-11-18 da F25** (nuova regola in R-MI-22).
- **Q6 — Una sola copia per ramo.** Risolta il 2026-11-18 (F25): le copie restano una per macchina ma si sincronizzano via git, con i commit scambiati direttamente fra le macchine (R-MI-26, R-MI-27, R-MI-28); divergono solo quando una sincronizzazione automatica non basta (R-MI-22).

---

Gli ID restano stabili. Una sostituzione conserva qui il requisito precedente, il successore e la data della conferma; una rimozione conserva motivazione e conferma dedicata dell'utente. Il piano operativo e le note di rilascio che toccano questi comportamenti devono indicare gli ID interessati. Le regole comuni sono in [AGENTS.md](../../AGENTS.md), sezione «Requisiti delle funzioni e tracciabilità».

## Correzioni del 2026-11-30 (seconda review pre-1.11.0)

Review statica di `v1.10.0...5ddc92bf` e piano `docs/PLAN.md` («Piano di stabilizzazione 1.11.0 — seconda review»). Le voci riportano il codice ai requisiti esistenti senza cambiarli.

| Voce | Requisito | Difetto | Correzione | Prova |
|---|---|---|---|---|
| S11-L1 | R-MI-09, R-MI-26, A6 | `file_git_rev` passava al peer Lettura l'espressione di revisione così com'era: poteva nominare riferimenti interni WIP, oppure essere letta da Git come opzione o pathspec | La revisione è ridotta a `HEAD`, nome breve di branch locale o oid completo verificato raggiungibile da `refs/heads`/`HEAD`; il percorso è un percorso d'albero senza assoluti né `..`; il primo genitore lo risolve l'host (`parent`), il root commit resta un'assenza legittima e un errore Git non diventa «file assente» | test Rust `projects::tests::file_git_rev_*`; chiamate aggiornate in `Editor.svelte` e `LaneReviewModal.svelte` |
| S11-L2 | R-MI-52, RV-R1 | La revoca di un telefono da parte di Studio invalidava la sessione ma lasciava le anteprime già pubblicate raggiungibili fino alla loro scadenza | Un solo percorso `invalidateDevice` per logout, revoca della PWA e revoca dell'host: sessione, codici, push, lavori rinviati, anteprime e socket; una pubblicazione di anteprima in volo dopo la revoca non ottiene un URL servibile | `relay/test/preview.test.ts`, `relay/test/task-delivery.test.ts` |
| S11-Q2 | R-MI-12, R-MI-13, R-MI-18, R-REM-19 | Il task poteva portare `local` in una coda replicata e l’avvio manuale dal desktop non consultava la macchina assegnata: il lavoro partiva sulla macchina che lo leggeva | ID assoluto scritto prima della replica; `local` migrato solo con la macchina che l’ha scritto, e il `writer` della coda è il peer autenticato e non quello dichiarato nel payload. Avvio desktop e PWA usano la stessa scelta (assegnata, poi auto-avvio, poi ultima copia) e una macchina assegnata spenta è uno stato esplicito | `test/{queue-replication,frontend-auto-dispatch,remote-multimachine,remote-queue,remote-task-commands}.test.ts`, `relay/web/test/multiMachine.test.ts`; due macchine reali da provare |
| S11-Q3 | R-MI-12/F19 | La replica sostituiva l’intero task: due modifiche a campi diversi fatte offline, una delle due spariva | Istantaneo logico per gruppo di campi più spareggio stabile, `updatedAt` come sintesi per ordinamento/proiezione; ricevute e transizioni di vita (`stateAt`, tombstone) conservate. Scrittori aggiornati: store, estensione `studio-tasks`, Companion; un lettore precedente senza metadati ricade sull’intero record | `test/queue-replication.test.ts`, `test/studio-tasks.test.ts`, `test/remote-multimachine.test.ts` |
| S11-U1 | R-MI-38, R-MI-64 | Richieste di aggiornamento sovrapposte condividevano pacchetto verificato ed eventi: un download tardivo poteva sostituire quello in attesa, e i 15 minuti liberavano un’operazione ancora viva | Un’operazione per macchina con identificativo, propagato a download, installazione, annullamento, eventi e riscontro remoto; pacchetto installabile solo dalla propria operazione; attesa viva finché il frontend manda il battito; silenzio, esito o annullamento la liberano | test Rust `studio_updater::`, `test/peer-update.test.ts` |
| S11-G1 | R-MI-47, R-MI-71 | Rollback e riapplicazione trattavano indice e working tree come un albero solo: una versione in stage e una diversa su disco finivano accorpate o perse | `LocalSnapshot` conserva separatamente `index_tree` e `worktree_tree`; riapplicazione con due fusioni a tre vie sul nuovo HEAD e verifica di entrambe; se una non si riapplica si torna allo stato iniziale (HEAD, indice, disco, file nuovi) | test Rust `github::restore` (14) e `github::sync` con CRLF e worktree di corsia |
| S11-G2 | R-MI-27, R-MI-61, R-MI-71 | Svuotamenti dell’avanzamento/unione senza riferimento persistente; il recupero poteva applicare l’istantanea in un altro worktree | Backup annotato (`worktreeKey`, base, indice, disco, operazione) con `refs/studio/pending-restore/<id>` scritto prima della prima scrittura; consumo solo a stato verificato; auto-recupero solo nel worktree che l’ha scritto; riferimenti di formato precedente solo espliciti, con destinazione | test Rust `github::restore` (worktree, legacy, cartella sporca, HEAD avanzato) |
| S11-G3 | R-MI-27, R-MI-61, R-MI-71 | La guardia per merge/rebase in corso controllava la radice del progetto, non il worktree effettivo della corsia | `copies::mutation_refusal` condiviso su avanzamento, unione automatica, pull, recupero e applicazione istantanea, applicato al worktree effettivo; nessun abort di operazioni non avviate da Studio | `a_merge_in_a_lane_stops_the_fast_forward_there`, `a_merge_in_a_lane_blocks_the_automatic_union` |
| S11-G4 | R-MI-73, R-MI-74, D2 | Un progetto con una sola copia remota risultava condiviso; `--no-verify` non salta `post-commit`; il ramo con stdin non aveva scadenza e teneva la guardia | Predicato sulle identità di macchina distinte; `core.hooksPath` inesistente solo nel processo del commit automatico; cattura con scadenza anche con stdin che abbatte l’albero e drena le pipe prima di liberare la guardia | `test/turn-commit.test.ts`, test Rust `github::turn_commit` (29) con hook di prova e processo bloccato |
| S11-G5 | R-MI-74 | Due copie con lo stesso percorso condividevano la chiave di avanzamento; rapporti vecchi o assenti potevano dichiarare allineata una copia o perdere un conflitto | Chiave `macchina\|percorso`; confronti serializzati con il rapporto del giro corrente; copie senza rapporto o commit falliti nominati, copia occupata mai toccata | `test/copy-align.test.ts` (stesso percorso, tre copie, `busy`, `merging`) |
| S11-S1 | R-MI-14, R-MI-62, R-MI-63 | `copy_wip_snapshot` rispondeva con un errore «Nessuna modifica da portare»: una chat su copie pulite veniva bloccata e un errore Git vero poteva sembrare «pulito» | Il comando Rust restituisce `null` solo per un worktree pulito; la base va confrontata prima di dichiarare l’assenza, un errore resta un errore e non si esegue ricezione/ripulitura per una fonte pulita | `test/session-move-safety.test.ts` (S11-S1), test Rust `github::copies` |
| S11-S2 | R-MI-14, R-MI-62 | L’import verificava il `cwd` del JSONL contro la partenza corrente e rifiutava il ritorno; un import riuscito con riapertura fallita riusava in seguito un transcript vecchio | `.transfer` registra identità e versione dell’handoff; export accetta la provenienza registrata, import è idempotente per versione, aggiorna solo una copia inattiva predecessore e rifiuta storie divergenti. La partenza resta protetta finché la destinazione non è scrivibile; un esito incerto si riprende con lo stesso trasferimento | test Rust `session_move::` (8 casi), `test/session-move-safety.test.ts`; Windows→Mac→Windows reale da provare |
| S11-S3 | R-MI-62 | «Annulla» spariva dopo 30 secondi anche con il cambio ancora prenotato | L’avviso di prenotazione vive quanto la prenotazione; il comando resta finché esiste, poi l’esito ha la scadenza breve | `test/session-move-safety.test.ts` (S11-S3) |

**Verifiche automatiche del 2026-11-30:** `node scripts/verify-nightly.mjs --full` verde su tutti i gate (types, clippy, 736 test Rust, suite JS completa, catalogo e setup); `npm run check` 0 errori; `cd relay && bun test` 195 passati con 6 soli `EBUSY` di pulizia cartelle temporanee su Windows; `bun run check:web` 0 errori. Restano le prove su due macchine reali e la prova del portachiavi macOS fra due build firmate in CI (S11-R1).

## Correzioni del 2026-12-01 (terza review pre-1.11.0 e omp 19.4)

Review statica di `5ddc92bf..ad5957dd` e piano `docs/PLAN.md` («terza review e omp 19.4», decisioni T11). I difetti non cambiano i requisiti esistenti; le correzioni le riportano al comportamento richiesto.

| Voce | Requisito | Difetto | Correzione | Prova |
|---|---|---|---|---|
| T11-G1 | R-MI-47, R-MI-71 | Un collegamento simbolico nuovo non tracciato non veniva tolto prima della riapplicazione (Git confronta il contenuto del bersaglio con il testo del link): pull e avanzamento toglievano le modifiche dal disco e restavano bloccati | Confronto per tipo di voce (link letto con `read_link`, file regolari per hash), una sola `ls-tree -r -z` e un solo `hash-object --stdin-paths` con scadenza, anche per i link a cartelle | test Rust `github::copies` (`un_symlink_non_tracciato_non_impedisce_l_avanzamento`, `un_link_diverso_dall_istantanea_non_viene_tolto`), `github::sync` (pull con symlink, conflitto con symlink); su Windows i test si saltano se il link non si crea |
| T11-G2 | R-MI-61, R-MI-71 | Il recupero automatico riapplicava il backup su qualunque HEAD, anche di un'altra branch o sopra commit nuovi | Riapplicazione automatica solo con la branch registrata uguale a quella corrente e la base antenata di HEAD; altrimenti il riferimento resta e il recupero è esplicito | test Rust `restore::un_backup_di_main_non_si_riapplica_su_un_altra_branch`, `un_backup_non_si_riapplica_sopra_una_storia_che_non_discende_dalla_base` |
| T11-G3 | R-MI-71, R-MI-74 | Raccolta di difetti minori: il blocco in corsia non nominava la cartella, l'errore del ripristino esplicito finiva solo nel log, l'avviso del backup poteva diventare un «file in conflitto», il `git add` del turno eseguiva `post-index-change`, un backup del vecchio formato non si recuperava su una copia avanzata | Cartella nominata nel motivo; `missing-destination:` e nuovo tentativo nella cartella attuale con errore mostrato nel dialogo; avvisi separati dai file; `core.hooksPath` neutralizzato anche nel `git add`; unione a tre vie per il formato vecchio | test Rust `github::{copies,restore,turn_commit}`; `test/pending-restore.test.ts` (4) |
| T11-A1 | R-MI-61, R-MI-74 | Il compito di unione di «Allinea tutto»/«Risolvi» nasceva senza macchina e, con la nuova scelta di avvio, partiva dove era acceso l'auto-avvio o sull'ultima copia usata — dove i riferimenti `refs/studio` citati nel compito non esistono | Il task nasce assegnato a questa macchina; un avvio bloccato produce un avviso con nome del task e motivo invece di sparire | `test/copy-task-start.test.ts` (2); due macchine reali da provare |
| T11-A2 | R-MI-74 | L'elenco delle copie in attesa si scriveva solo a fine giro, quando la striscia non lo mostrava più: copie spente o occupate mai nominate | Elenco scritto prima dello scambio e mostrato anche a giro concluso («Allineamento fatto · In attesa di …») | `test/copy-align.test.ts` |
| T11-S1 | R-MI-14, R-MI-62 | Dopo un rifiuto la partenza tornava scrivibile mentre la destinazione era già lo scrittore attivo: due storie divergenti | Una destinazione più avanti, o con lo stesso trasferimento già registrato, non produce più un rifiuto certo; la partenza resta congelata e il trasferimento si riprende | test Rust `session_move::la_destinazione_gia_avanti_non_risponde_un_rifiuto_certo`, `un_nuovo_tentativo_sulla_copia_proseguita_e_un_esito_incerto`, `un_trasferimento_diverso_sulla_copia_divergente_e_un_rifiuto_certo` |
| T11-S2 | R-MI-14 | Nel ritorno la nota d'arrivo mappava l'origine su se stessa e lasciava i percorsi della macchina intermedia non mappati | `arrival_notice` elenca provenienza e origine, deduplicate e omesse quando coincidono con la cartella attuale | test Rust `session_move::la_nota_del_ritorno_mappa_provenienza_e_origine` |
| T11-S3 | R-MI-14 | Una catena su tre copie veniva rifiutata perché la destinazione conosceva solo i propri marker | L'export dichiara l'origine dell'intestazione e l'identità del trasferimento (`session_move_manifest`, comando locale); la destinazione li accetta solo se coerenti con il transcript e li registra per riconoscere un nuovo tentativo. Export e import sul filo restano gli stessi comandi e la stessa risposta | test Rust `la_catena_a_tre_copie_accetta_solo_l_origine_dell_intestazione`, `l_identita_del_transferimento_resta_la_stessa_fra_i_tentativi`; `test/session-move-safety.test.ts` |
| T11-S4 | R-MI-62 | Se la destinazione era irraggiungibile prima di qualunque invio, la partenza restava in sola lettura per sempre | Una sequenza di soli errori di trasporto vale come rifiuto: la chat torna scrivibile e le modifiche restano alla partenza | `test/session-move-safety.test.ts` («una destinazione spenta prima dell invio sblocca la partenza») |
| T11-S5 | R-MI-62 | «Annulla» della prenotazione restava visibile quando la corsia riprendeva un'altra chat | Il comando confronta la sessione prenotata con quella attiva della corsia | `test/session-move-safety.test.ts` |
| T11-U1 | R-MI-38, R-MI-64 | Un'operazione locale con pacchetto pronto scadeva dopo 15 minuti e veniva sostituita da una richiesta remota; l'attesa locale non mandava battito | Un pacchetto locale pronto tiene viva l'operazione, il rifiuto remoto è esplicito (`prepared`) e la richiesta remota aggiorna il battito | test Rust `studio_updater::un_pacchetto_locale_pronto_non_scade_e_non_si_sostituisce`, `un_attesa_lunga_non_libera_l_operazione` |
| T11-U2 | R-MI-38 | Un aggiornamento chiesto da un'altra macchina non mostrava qui avanzamento né «Annulla download», e «Scarica» restava attivo | Il ramo remoto lega l'operazione al negozio locale | `test/peer-update.test.ts` («lega la propria operazione al negozio…») |
| T11-U3 | — | Gli errori dell'updater erano testi fissi in italiano o solo in inglese | Codici `update-error:*` tradotti con chiavi IT/EN | `test/peer-update.test.ts`, `cargo test --lib studio_updater` |
| T11-Q1 | R-MI-15, R-MI-12 | Due consegne arrivate nello stesso momento per lo stesso progetto leggevano la coda prima che l'altra avesse scritto: una spariva da disco, memoria e ricevute, mentre il relay aveva già tolto entrambe le righe | Le consegne di un progetto passano da una catena unica (`withDeliveryLock`) e coda e ricevute si rileggono dentro la sezione critica | `test/tasks-store.test.ts` («due consegne simultanee allo stesso progetto restano entrambe in coda e su disco») |
| T11-Q2 | R-MI-15, R-REM-22 | Il relay toglieva la riga del lavoro rinviato con qualunque esito, anche `ok:false`: progetto non ancora caricato o coda non scrivibile facevano perdere il lavoro | La riga sparisce solo con `ok:true` o con un errore definitivo (`rejected`, `unsupported`); gli errori transitori liberano la consegna e la ritentano con attesa da 2 a 60 secondi, e un host che non manda il codice mantiene il comportamento vecchio | `relay/test/task-delivery.test.ts` (transitorio riconsegnato, definitivo con avviso al telefono, senza codice) |
| T11-Q3 | R-MI-15 | Una consegna in volo non scadeva mai: un evento perso all'avvio a freddo, un socket sostituito o una PWA chiusa lasciavano il lavoro «in attesa» fino al riavvio del relay | Scadenza che libera la consegna senza cancellare la riga, pulizia per socket anche quando viene sostituito, chiusura della PWA che libera la chiave; lato host i comandi restano nel buffer finché il frontend non dichiara il listener pronto (`remote_frontend_ready`) | relay `task-delivery.test.ts` (scadenza, socket sostituito, PWA chiusa); Rust «commands buffered until frontend ready» |
| T11-Q4 | S11-Q3 | L'editor timbrava contenuto e opzioni a ogni tasto: una modifica offline alle opzioni fatta altrove veniva persa | `content` e `options` si timbrano solo se cambiano davvero | `test/queue-replication.test.ts` (telefono cambia il modello, PC il testo) |
| T11-Q5 | R-MI-13 | Avviare subito su un'altra copia un task appena creato mandava la coda della copia remota invece di quella locale: «task non trovato» | `ensureTaskOnCopy` usa la coda della tessera da cui parte l'avvio | `test/remote-queue.test.ts` |
| T11-Q6 | R-MI-13, F20, D-T1 | «Avvia» su un task non assegnato si bloccava con «macchina spenta» se il titolare dell'auto-avvio o l'ultima copia usata erano offline | Senza assegnazione la scelta ripiega sulla copia in linea più recente, preferendo questa; lo stato esplicito resta per una macchina assegnata spenta. Desktop e PWA usano la stessa funzione | `test/frontend-auto-dispatch.test.ts`, `relay/web/test/multiMachine.test.ts` |
| T11-Q7 | R-MI-12, S11-Q3 | Una ripresa fatta da una 1.10 (che alza solo `updatedAt`) restava rimossa sulle copie 1.11 | Per una voce scritta senza metadati vale `updatedAt` come istante di vita | `test/queue-replication.test.ts` (con e senza spec) |
| T11-Q8 | S11-L1, R-MI-15 | Lacune di copertura: nessun test sullo store reale per la marca `missed`, la scrittura fallita, la ricevuta di uno scrittore vecchio; nessun test di `file_git_rev` dal percorso del collegamento | Test aggiunti | `test/tasks-store.test.ts`, `relay/test/task-delivery.test.ts`, Rust `link::catalog::read_only_peer_can_read_a_file_revision_on_the_host` |

**Limiti noti accettati:** il manifest è locale, quindi una catena che parte da una copia remota (finestra su una macchina, chat su un'altra, destinazione su una terza) resta al rifiuto certo di prima, senza perdita di dati; le modifiche solo in stage non viaggiano con «Porta qui le modifiche». Il rinomino delle voci `Altre istanze` → `Dispositivi` è solo nei testi.

## Verifiche mirate del 2026-12-13

R-MI-07/11/21/62/85 — Superati `link::host::` (10 casi, inclusa la conferma scaduta), `test/ask-form-session.test.ts`, `test/picker-entries.test.ts`, `test/session-move-safety.test.ts` e `test/snapshot-publisher.test.ts` (aggiornamenti continui e trasporto lento). Verifica statica del cambio copia durante un'apertura tardiva. Le 100 revisioni di scenario non sostituiscono una prova di carico o di interruzione tra due desktop fisici.

## Correzioni del 2026-12-03 (quarta review pre-1.11.0)

Review statica di `v1.10.0..40cf94ff` e piano `docs/PLAN.md` («quarta review», decisioni D-F1…D-F4 approvate il 2026-12-03; D-F3 con l'alternativa «permesso File»). I difetti non cambiano i requisiti esistenti; le correzioni le riportano al comportamento richiesto. Prove: test mirati delle fette, poi `verify:nightly -- --full`; le prove reali a due macchine sono in `PLAN.md` § 9.

| Voce | Requisito | Difetto | Correzione | Prova |
|---|---|---|---|---|
| F11-L1 | R-MI-09, R-MI-16, R-MI-17, R-MI-39 | Un peer in sola Lettura poteva mandare `X-Studio-Authenticated-Peer` con altre maiuscole e farsi passare per una terza macchina con più permessi | Dagli header del peer si toglie ogni `x-studio-authenticated-peer`, in qualunque grafia, prima di scrivere l'identità vera; nomi duplicati dopo la normalizzazione rifiutati. Gli altri header passano (gli allegati della chat remota usano `x-omp-session-key` e `x-omp-file-name`) | Rust `link::tests::a_peer_cannot_smuggle_an_authenticated_identity` (anche allegati), `duplicate_peer_headers_are_refused_after_normalization` |
| F11-L2 | R-MI-36, R-MI-37 | Ogni `exec_start` cancellava le cartelle di tutti gli altri job, artefatti compresi | La pulizia durante il lavoro tiene i job noti e toglie solo quelli scaduti; la pulizia totale resta all'avvio | Rust `link::exec::tests::a_finished_job_keeps_its_artifacts_when_another_job_starts` |
| F11-L3 | R-MI-53 | In rete locale chi avviava l'abbinamento salvava l'altra macchina con tutti i permessi senza confermare le 6 cifre | Conferma su entrambi gli schermi (D-F1, messaggio `PairConfirm`); un rifiuto o una chiusura su un lato chiude subito anche l'altro, senza aspettare la risposta del secondo utente | Rust `a_lan_pairing_needs_the_confirmation_on_both_screens`, `a_remote_cancel_ends_the_pairing_before_the_local_answer`; prova reale Mac + PC da fare |
| F11-L4 | R-MI-17, R-MI-34 | Un salvataggio con uno snapshot vecchio poteva riportare su disco una macchina revocata o un permesso tolto | Ogni scrittura di `instances.json` passa da `save_current`, che sotto `save_gate` salva la configurazione corrente | Rust `saving_never_writes_an_older_configuration_over_a_newer_one` |
| F11-L5 | R-MI-09 | I comandi di pubblicazione delle anteprime Lab bastava la Lettura per sostituirli o riempire la memoria | Permesso File (D-F3) e limite di 16 MiB per pubblicazione, anche in locale | Rust `preview_publishing_requires_the_files_scope`, `a_publish_over_the_limit_is_refused`; `test/acl-coverage.test.ts` |
| F11-L6 | R-MI-54 | Il codice breve aveva 39 bit invece di 40 | 8 byte da `OsRng` | Rust `every_position_of_the_short_code_uses_the_whole_alphabet` |
| F11-G1 | R-MI-47, R-MI-71 | La pull svuotava la cartella prima del fetch (fino a 10 minuti) e non guardava se un agente ci lavorava: le scritture fatte in quel momento si perdevano | Rifiuto con agente o editor al lavoro; fetch prima di toccare la cartella, poi istantanea, `merge --ff-only` o `rebase --fork-point` locali (come `pull --rebase` dopo un force-push) e riapplicazione | Rust `test_la_pull_con_un_turno_in_corso_si_rifiuta`, `test_la_pull_fa_la_rete_prima_di_toccare_la_cartella`, `test_la_pull_dopo_un_force_push_riprende_solo_i_commit_locali` |
| F11-G2 | R-MI-71 | Il push di «Sincronizza» non aveva scadenza e teneva la guardia del repository | Push con scadenza di rete, guardia rilasciata prima del push | Rust `test_il_push_che_non_risponde_scade`, `test_il_push_di_sincronizza_non_tiene_la_guardia` |
| F11-G3 | R-MI-73 | Un commit di fine turno trovato occupato non veniva ritentato e i file del turno uscivano dall'auto-commit | D-F2: base conservata, nuovi tentativi a 2/5/15/30/60 s e poi a fine giro delle copie; il turno successivo usa la base vecchia così com'è, e se finisce con un errore il tentativo rimasto riparte | `test/turn-commit.test.ts` (4 test F11-G3), Rust `un_turno_altrui_in_corso_ferma_il_commit` |
| F11-G4 | R-MI-28, R-MI-63, S11-G1 | Lo spostamento delle modifiche, la pull e l'avanzamento perdevano lo stage (parziale o completo) e il contenuto di un file tolto con `rm --cached` | D-F4: l'istantanea conserva l'indice quando differisce da HEAD e la partenza lo ritrova; un file tracciato assente dall'indice ma presente su disco ferma l'operazione prima di creare l'istantanea, con un rifiuto che non si ritenta | Rust `the_source_keeps_its_partial_stage_after_the_move`, `the_source_keeps_a_fully_staged_change_after_the_move`, `a_file_removed_from_the_index_stops_the_move`, `…_after_the_snapshot_stops_the_move`, `…_stops_the_advance`, `test_la_pull_si_rifiuta_se_un_file_tracciato_non_e_piu_nell_indice` |
| F11-G5 | Clonazione (RV-G9) | «Annulla clonazione» poteva restare appesa su macOS/Linux e lasciare la cartella parziale | Clone in un gruppo di processi proprio e attesa limitata delle letture | Rust `l_annullamento_del_clone_torna_e_toglie_la_cartella_parziale` |
| F11-G6 | R-MI-28 | `copy_wip_finish` ripetuto dopo una risposta persa diceva che la partenza era cambiata | La seconda chiamata su una cartella già pulita riesce senza toccare nulla | Rust `finishing_the_same_snapshot_twice_is_idempotent` |
| F11-S1 | R-MI-14 (F29) | Una prenotazione o uno spostamento partito bloccato riprendeva sul modello predefinito senza chiedere | Con un modello assente la scheda mostra sempre il selettore; la scheda reagisce solo a una decisione nuova | `test/session-move-safety.test.ts` «Modello assente su una prenotazione (F11-S1)» |
| F11-S2 | R-MI-62 | Scegliere una macchina durante uno spostamento in corso nascondeva la sua scheda e ne lasciava una bloccata | Lo spostamento in corso resta; il secondo comando risponde «in attesa» | stesso file, «Un secondo comando durante lo spostamento (F11-S2)» |
| F11-S3 | R-MI-62, S11-S3 | «Annulla attesa» dalla scheda lasciava un «Annulla» morto sotto il composer | La scheda annulla dalla stessa strada del composer | stesso file, «Annulla attesa» dalla scheda (F11-S3) |
| F11-S4 | R-MI-28 | «Annulla» delle modifiche portate cercava la copia solo per percorso | Percorso e macchina, comprese le corsie | stesso file, «percorso e macchina (F11-S4)» |
| F11-S5 | R-MI-14, R-MI-63 | Un giro delle copie in corso fermava il cambio macchina con «copie non sullo stesso commit» | `syncCopy` ritenta su `skipped: busy` | stesso file, «Giro delle copie occupato (F11-S5)» |
| F11-Q1 | R-MI-15, S11-Q3 | Una consegna tardiva ritimbrava lo schedule di tutti i task `missed` e annullava la scelta fatta sull'host | Si timbrano solo i task cambiati in consegna | `test/tasks-store.test.ts` «F11-Q1» |
| F11-U6 | R-MI-69 | Un'attesa oltre 15 minuti lasciava passare una seconda richiesta di aggiornare omp | Battito a ogni giro | `test/omp-peer-update.test.ts` (U6), Rust `il_battito_di_attesa_tiene_occupata_la_macchina` |
| F11-U7 | R-MI-38, R-MI-64 | La macchina che chiedeva l'aggiornamento perdeva la riga «in attesa» dopo 30 minuti | Il follow continua finché arrivano stati; scade solo per silenzio o macchina spenta | `test/peer-update.test.ts` (U7) |

2026-12-28, «mi dice che su pie-cn-ltc13 il ramo main sta già lavorando ma non è vero» — R-MI-94: prima di rifiutare un avvio per un lavoro pubblicato da un'altra macchina si ripete lo scambio con lei; una domanda dedotta a fine turno non è più un lavoro. Prova: `test/execution-guard.test.ts`, `test/execution-guard-remote-session.test.ts`; due computer reali non provati.

2026-12-28, «mi conta 7 totali ma lo apro e ci sono solo 4» — R-MI-13, R-MI-15: il chip usa i gruppi del cassetto; un task cancellato in una copia esce dallo specchio dell'altra anche con una modifica in attesa. Sul Mac i tre in più erano S09, S12 e S62, rimossi alle 08:47 e rimasti nello specchio del PC. Prova: `test/notification-presence.test.ts`, `test/task-editor-sync.test.ts`; conteggio nell'app installata da riprovare.

2026-12-24, correzioni prima della 1.12.0 (utente: «correggi pure tutto, non solo i più gravi, ma anche tutti gli altri problemi che hanno trovato») — R-MI-94: una macchina che non può confermare lo stato vale come offline solo per le esecuzioni già note; non blocca ogni invio. Un messaggio iniziale fermato dalla protezione torna nel composer, un task torna in coda. Prova: test Rust e frontend; due computer reali non provati.

## Correzioni del 2026-12-29 (dati dell'altra macchina)

Fonte: utente, 2026-12-29, dopo «perché vedo questi rami quando sono sul progetto da pc windows se sul mac sono chiusi?»: «verifica anche se ci sono altri fix stupidi del genere in progetti multi-istanza», poi scelta di tutti i punti proposti via `ask`.

| Requisiti | Correzione | Prova |
|---|---|---|
| R-MI-06 | Un prototipo Lab su una copia remota si apre e si chiude nel registro dell'host (`open_lab`); l'assistente delle automazioni usa cartelle, modelli e disco dell'host; menu Finder e terminale assenti sui file remoti | controllo dei tipi; non provata fra i due computer |
| R-MI-11 | Un conflitto su una macchina spenta non chiede attenzione | controllo dei tipi |
| R-MI-12 | Riordino della tessera con tutte le sue copie; posizione conservata ai riepiloghi dell'host | `test/context-menu-and-tree.test.ts`, `test/remote-projects.test.ts` |
| R-MI-13 | Una voce per task in popover, Companion e conteggio dei programmati | `test/companion-presentation.test.ts`, `test/multi-instance-state.test.ts` |
| R-MI-15, F12 | «Al reset» scaduto prima della consegna resta fermo; «Avvia ora» non viene annullato dalla consegna; stesso percorso su due macchine: la coda è quella locale, senza specchio | `test/remote-queue.test.ts`, `test/multi-instance-state.test.ts` |
| R-MI-44 | Decisioni «stesso progetto» con un separatore unico; quelle già salvate si convertono | `test/multi-instance-state.test.ts`, `test/link-decisions.test.ts` |
| F29 | Righe dello storico distinte per macchina e sessione | controllo dei tipi |
| R-MI-07 | Una chat nuova aperta da un'altra finestra non è più scambiata per una sessione contesa: l'avviso «un altro processo omp» compare solo se lo dichiara omp. A turno in corso lo storico mancante si recupera a fine turno; se non manca nulla, nessun avviso | `test/agent-session-recovery.test.ts` «Chat nuova aperta da un'altra finestra»; non provata fra i due computer |

Limite: se due macchine hanno nello stesso percorso due progetti diversi, la tessera remota mostra la coda locale.
