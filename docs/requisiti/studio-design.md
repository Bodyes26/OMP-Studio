# Studio Design — registro dei requisiti

**Stato del registro:** approvato il 2026-12-21 (modulo `ask` di questa sessione: «Sì, procedi con il prototipo della superficie»); SD-004 riformulato e SD-015 aggiunto il 2026-12-21 (F9, F10). Nessun requisito chiuso: la prova tecnica su OpenPaper (corsia wt-4) è registrata sotto «Verifiche» come esplorazione, non come verifica.
**Task di origine:** S12 (Studio Design), con S09, S10, S11, S61, S62, S63, S64 e S65 come parti dello stesso disegno.
**Registri toccati dal cutover:** [anteprima.md](anteprima.md) (ANT) e [laboratorio.md](laboratorio.md) (R-LAB).

## Fonti

Citazioni di Maurizio, 2026-12-21 (sessione di questa chat, moduli `ask`):

- **F1 — Unificare:** «potrebbe essere proprio questo lo strumento che unisce e sostituisce i prototipi e i laboratori».
- **F2 — Due ritmi:** «da un lato mi è molto rapido partire subito in prototipo invece che aprire un ramo apposta per il laboratorio, dall'altra è comodo invece avere qualcosa di dedicato quando voglio provare cose che so che ci saranno più interazioni o so che ci vorrà tempo e nel frattempo voglio fare altro nel main».
- **F3 — Problema 1:** «usa un design del cazzo completamente scollegato da quello che voglio, fa le cose troppo "semplici" per cui perdo tempo a sistemare un prototipo per come lo voglio».
- **F4 — Problema 2:** «quando gli dico di implementare nel codice reale quello fatto nel prototipo a volte si perde dei pezzi (vedi per esempio su questo progetto il tool ask quando l'abbiamo rifatto ci siamo tornati una seconda volta perché mancavano dei pezzi)».
- **F5 — HTML per tutti i progetti:** «metti per esempio che lavoro sul progetto del firmware di un ereader, poi il giorno dopo su un asp.net, poi su una pagina web, poi sull'app ios [...] ci sta dire che i prototipi vengono fatti in html [...] e che magari per ogni progetto c'è una regola di traduzione specifica per il suo applicativo».
- **F6 — Contratto:** scelta «specifica congelata e versionata» fra le opzioni proposte.
- **F7 — Ordine:** scelta «prima la superficie»; contratto e base del prototipo «non hanno un peso su cosa io vedo nell'utilizzo ma su come studio lavora con l'agente, quindi li vedi tu».
- **F8 — Approvazione del registro (2026-12-21):** registro approvato; ANT-008 sostituito in parte da SD-013 con conferma dedicata («Sì, sostituisci ANT-008 in questo modo»); superficie «colonna centrale, con la possibilità di staccarla in una finestra»; disegno a mano libera e lavagna a due mani (M651, M655) «dopo».
- **F9 — Posizione delle versioni (2026-12-21, chat della corsia wt-4):** «scelta per progetto, default C esatto, A come opzione che chiede all'utente di selezionare una cartella del progetto o di crearne una nuova dove salvare»; «se faccio A e ho già un git non voglio sporcarmi la storia leggibile [...] non voglio trovarmi 10 commit per dei prototipi, forse per quello ci sta creare un branch apposta ma secondo me deve essere trasparente per l'utente (ora i branch sono schede apposta sotto la barra dei progetti)».
- **F10 — Contenuto della cartella scelta (2026-12-21, stessa chat):** «nella cartella scelta [...] ha senso che vada l'ultima versione, metti che non finisco subito o voglio vederla per caso altrove [...] metti anche che tipo chiudo il progetto da studio»; «puoi aggiornare il registro sì».
- **F11 — Spazio e macchine (2026-12-21, stessa chat):** spazio «infiniti direi non facciamoci problemi di questo tipo»; remoto «non lo so, sulla macchina abbinata sì vedi tu cosa è fattibile».
- **F12 — Regola di traduzione automatica (2026-12-21, modulo `ask`, stessa chat):** «io non mi aspettavo di dover leggere quel documento di regole di traduzione. Mi aspettavo che [...] al primo prototipo che si crea per un progetto [...] deve crearsi lui in automatico questo documento [...] visto che in quel momento lì, lui ha tutti i riferimenti di come è fatto il codice effettivo del programma e come è fatto invece il codice dei prototipi. Al massimo può fare qualche domanda all'utente [...] la tabella la preferisci come grid view o come tabella HTML semplice [...] che poi verranno salvate e non verranno più chieste»; formato: «va bene con Markdown».
- **F13 — Primo uso reale (2026-12-26, sessione della revisione, dopo il design «Studio 2.0 - linguaggio di pietra»):** «è la prima volta che usiamo studio design [...] l'elenco delle versioni [...] è inutilizzabile così».
- **F14 — Versione = richiesta:** «una versione per ogni mia richiesta, nel senso che ha fatto una V1, poi ho chiesto delle modifiche e lui fa tutto quello che deve fare e mi fa la V2, con un breve titolo»; varianti: «mi mette le tre tavole vicine per le tre varianti anzi forse è meglio così».
- **F15 — Popover:** «non so neanche quanto abbia senso dedicare una colonna intera [...] possiamo renderlo un popover con l'elenco per le versioni».
- **F16 — Ferma o interattiva:** «molte volte voglio partire da un design fermo [...] e poi ci aggiungiamo la logica [...] deve essere smart l'agente a capire cosa fare. Possiamo valutare un comando rapido sopra un'anteprima ferma che chieda all'agente di renderlo un prototipo interattivo [...] magari a un subagente con contesto così il principale resta disponibile».
- **F17 — Feedback in chat:** «scriverle in chat è alla fine la cosa più malleabile [...] un tasto rapido sulla tavola che mette lo stato completo di tutte le opzioni nel messaggio, con poi uno spazio nel messaggio per me per aggiungere feedback»; «al click mi aspetto che si toggla la checkbox». Conferma dedicata nel modulo `ask` del 2026-12-26: «Sì, sostituisci SD-006».
- **F18 — La prova resta ferma:** «l'agente crea una copia della tavola così le mie opzioni restano sulla tavola fissa ma l'agente ha una copia dove proporre le sue nuove opzioni».
- **F19 — Tutto insieme, Studio Design per primo:** «fai tutto insieme»; «sconsiglierei altamente all'agente di usare i prototipi normali [...] venga sempre scelto per primo, anche se l'utente parla esplicitamente di prototipo o anteprima».
- **F20 — Regole di design:** «se c'è un design.md e/o product.md studio design dovrebbe rispettarlo, se non c'è deve partire con regole di design fedeli al progetto aperto esatto salvo esplicita richiesta. Se proprio non c'è nulla [...] regole di fallback».
- **F21 — Documenti di design:** «dovrebbe poi aiutare l'utente ad aggiornare o creare dei riferimenti design.md [...] mi proponesse come opzione di rimuovere preview.md e aggiornare product.md per il nuovo design 2.0». Via libera all'implementazione: «Direi che puoi procedere».
- **F22 — Rifinitura (2026-12-28, chat):** «c'è da fare un po' di polish, principalmente mancano animazioni, micro-interazioni, feedback e lo trovo un po' lento, tipo a passare da una versione all'altra su tavole abbastanza leggere». Scelte nei moduli `ask` dello stesso giorno: dissolvenza solo dove cambia; ultime 3 versioni viste tenute vive, con «Ricomincia»; in griglia la versione nuova si aggiorna da sola e si segnala; la tavola cresce dal suo posto; avvio «tutto insieme».
- **F23 — Lavoro dell'agente visibile (2026-12-28, modulo `ask`):** «potessi vedere in tempo reale che costruisce i componenti top ma anche solo vedere che una determinata tavola è ancora in sua lavorazione sarebbe comodo [...] mi si è aggiornato per passare alla v5 [...] ma in realtà l'agente non aveva ancora finito di lavorare, ho capito che ha finito solo quando ha scritto in chat».
- **F24 — Barra strumenti (2026-12-28, modulo `ask`):** «ora è troppo "grezza" con pulsanti e comandi che sembrano buttati lì senza criterio».
- **F25 — Dopo la prova di «Barra e movimento» (2026-12-28, chat):** «avrebbe senso che le lavagne fossero schede dell'editor [...] ogni lavagna deve essere una sua scheda completa della colonna editor. Facendo così già togliamo un componente dalla barra»; «ci sta l'opzione A ma invertendo la posizione di selettore tavola e selettore versione»; «non mi piace invece come fa vedere la costruzione, esploriamo un po' di soluzioni diverse per quelle animazioni anche portando il design caratteristico di studio».

- **F26 — Barra approvata, scavo e navigazione (2026-12-28, chat):** «la barra così mi piace, va bene»; «doppio click fuori dalla tavola mi riporta alla vista lavagna completa»; «una scorciatoia da tastiera per passare da una tavola all'altra quando si è dentro una tavola»; «per la costruzione mi piace un sacco A, lo scavo»; «più dettagli abbiamo da vedere step per step secondo me meglio è ma se per esempio non possiamo vedere l'inizio della anteprima finché non l'ha finita totalmente è un po' inutile l'effetto scavo».

- **F27 — Prima l'agente (2026-12-28, modulo `ask`):** costruzione a parti «per le tavole nuove o rifatte in buona parte»; nota: «il fatto di vederlo è un'accortezza mia ma voglio che l'agente abbia il modo più veloce e efficace per costruire prototipi. Voglio anche che sia fattibile per l'agente usare subagenti per creare in contemporanea più tavole o che più subagenti lavorino sulla stessa tavola, adesso si può fare? indaga bene».

- **F28 — Design come dialogo (2026-12-28, chat, dopo il selettore dei modelli):** «mi ha dato molto fastidio che [...] l'agente ha fatto prima tutto per conto suo, verificando il lavoro tra l'altro nel suo browser»; «io voglio che design sia uno strumento di dialogo visivo tra me e l'agente ma non trovo furbo che l'agente faccia il doppio lavoro prima con gli strumenti suoi e poi riporta su design». Proposte approvate lo stesso giorno: «dobbiamo farle queste modifiche, anche a costo di aggiungere tool e strumenti in design per aiutare l'agente [...] l'agente deve poter fare tutto su design e deve preferirlo sia perché è lo strumento che dà feedback immediato a me sia perché dovrebbe essere di pari efficacia al browser o altri tool».

- **F29 — Segno di lavoro durante una domanda (2026-12-29, chat):** «c'è qualche bug sul riconoscimento di quando l'agente sta lavorando su design perché anche se aveva finito e mi chiedeva già altro continua a dire che è in lavorazione». Precisa SD-031: quando l'agente apre una domanda la versione non è più in lavorazione; lo torna al salvataggio successivo.
- **F30 — Versioni dopo una risposta (2026-12-29, chat):** «se la modifica segue una risposta a una domanda col tool non la conti come nuova versione». Precisa SD-017: dopo una risposta, anche differita, il primo aggiornamento apre una versione e i salvataggi successivi della stessa richiesta restano insieme. La sola risposta non crea una versione.
- **F31 — Zoom e scorrimento (2026-12-30, chat e modulo `ask`):** «dobbiamo gestire meglio i comandi di zoom e scorrimento su studio design». Scelti nel modulo tutti gli interventi proposti: zoom graduale, fermo sul puntatore, sopra i prototipi, pizzico sul Mac, trascinamento con Spazio o tasto centrale, tastiera, limiti. In griglia la rotella scorre; la tavola aperta scorre come una pagina; le versioni affiancate scorrono insieme. Nota: «dove c'è il comando dello zoom a schermo il click al centro lo porta al 100%, vorrei che invece alternasse tra 100% e fit».

## Evidenze

- **Uso reale (60 giorni):** 80 chiamate `studio_preview`, quasi tutte in OMP-Studio; un solo prototipo del Laboratorio (FirstSpark, chiuso il 2026-11-13), nessuna bozza libera.
- **Retrospettiva Composer (16–17/12, sessione 01a27e12) e Coda/Home (18/12, sessione 01a28877):** prime versioni ridisegnate da zero; l'agente non aveva letto `RoleMenu`, `ThinkingMeter`, `ReasoningSlider`, logo del provider, `OmpWelcome`, `AgentPanel`. Richieste dell'utente: «nel prototipo mancano tanti pulsanti e indicazioni», «manca la selezione del ruolo», «manca anche il logo del provider». In implementazione si sono persi gruppi di operazioni chiusi, «ultime 5 operazioni» e tipi di tacca, recuperati il 18/12 (`999c0839`): non erano scritti nel registro e i subagenti avevano il prototipo solo come «riferimento CSS».
- **Retrospettiva Ask (20–21/12, sessione 01a29498):** la 5D approvata viveva in `proto/` (ignorato da git); le istruzioni ai subagenti indicavano `ask.md` e nessuno ha riletto il file. Persi numero in testata, tasti 1–9 visibili, tasti col fuoco sul corpo, nota in riga con «Chiarisci», domanda centrata, opzioni da 44 px; recuperati il 21/12 (`a6c029a3`). Le verifiche del 20/12 confrontavano il componente con sé stesso.
- **Riferimenti esterni (ricerca del 2026-12-21):** Paper e Subframe disegnano direttamente in HTML/CSS; Figma Code Connect associa per progetto i componenti di design ai componenti reali, con istruzioni per connessione; Figma Specs tiene requisiti e design nello stesso documento letto dall'agente; Figma `get_screenshot` e la regola «valida 1:1» per la parità. Fonti: [Code Connect](https://developers.figma.com/docs/code-connect/), [Figma MCP](https://developers.figma.com/docs/figma-mcp-server/), [Paper MCP](https://paper.design/docs/mcp), [Subframe](https://docs.subframe.com/concepts.md).

## Requisiti

| ID | Stato | Requisito | Scenario concreto |
|---|---|---|---|
| SD-001 | attivo, approvato (F1, F2, F8) | Un solo strumento per anteprime e prototipi, con due ritmi sugli stessi dati: **rapido** nella chat in cui si lavora, **dedicato** in una corsia propria che procede mentre l'utente lavora sulla Principale. Un lavoro rapido può diventare dedicato senza ripartire: versioni, note e specifica passano con lui. | Si parte in chat su una card; dopo tre versioni si sposta in una corsia dedicata e si continua sulla Principale; le tre versioni e le note restano. |
| SD-002 | attivo, approvato (F5, F8) | I prototipi sono pagine HTML/CSS con i token del progetto, per qualsiasi tipo di progetto. Studio non deve avviare l'applicazione reale. | Firmware di un e-reader e sito ASP.NET: entrambi prototipati in HTML nella stessa superficie. |
| SD-003 | attivo, approvato (F5, F8); precisato il 2026-12-21 (F12) | Ogni progetto ha una **regola di traduzione** versionata: come gli elementi e i token del prototipo diventano componenti, stili e stati del suo applicativo (Svelte, Web Forms, SwiftUI…). La scrive **l'agente, in automatico, al primo prototipo del progetto**, ricavandola dai sorgenti dell'applicazione e dal prototipo; all'utente pone solo le scelte che i sorgenti non decidono, spiegando che si fissano una volta, e non le richiede più. L'utente non deve leggerla; può modificarla se vuole. Formato: Markdown con righe numerate e ID stabili. L'implementazione la legge sempre. Testo precedente: «Alla prima necessità l'agente la propone ricavandola dai sorgenti; l'utente la può modificare». | Progetto ASP.NET: la regola dice che un elenco del prototipo diventa un `GridView` con le classi del progetto; l'implementazione la applica senza che l'utente lo ripeta. |
| SD-004 | attivo, approvato (F4, F8); riformulato il 2026-12-21 (F9) | Ogni versione mostrata è conservata e versionata **per progetto**, nella posizione scelta per quel progetto (SD-015), con titolo, data e chat e turno di origine. Una versione vecchia si riapre com'era, non come il file è oggi. Testo precedente: «conservata e versionata nel progetto». | Due sessioni hanno scritto `proto/ask.html`: dalla galleria si apre la versione del 20/12 e da lì si torna al turno che l'ha prodotta (S10, S61). |
| SD-005 | attivo, approvato (F8) | Due versioni si confrontano affiancate o sovrapposte alla stessa scala. | 5 contro 5D affiancate, con divisore trascinabile (S63). |
| SD-006 | **sostituito** da SD-019 il 2026-12-26, conferma dedicata nel modulo `ask` (F17). Testo originale: | Più note e voti sullo stesso fotogramma, numerati in modo coerente, modificabili, riordinabili ed eliminabili; partono in un solo messaggio legato alla versione su cui sono state scritte. | Tre riquadri sulla 5C e un voto «tieni» sulla rapida: un messaggio con immagine annotata; se nel frattempo è arrivata la 5D, Studio lo dice (S09, S62). |
| SD-007 | attivo, approvato (F8) | Lo stato della demo (campi, schede, scroll) sopravvive all'arrivo di una nuova versione; si può congelare la versione che si sta provando e passare alla nuova quando si è pronti. | Questionario compilato a metà: la nuova versione arriva in attesa e non resetta i campi (S09). |
| SD-008 | attivo, approvato (F8) | Varianti affiancate con nome e motivazione, sugli stessi dati; si può chiedere una nuova versione che unisca parti di due varianti. | Tre varianti della coda; «prendi la riga della B e la testata della C» (S64). |
| SD-009 | attivo, approvato (F4, F6, F8) | All'approvazione Studio **congela la versione** e ne ricava una **specifica**: elementi, stati, misure, tasti, testi e token, una riga per voce. L'utente la rivede prima che parta l'implementazione; specifica e versione congelata sono versionate insieme. | Approvando la 5D, la specifica elenca «numero nella testata», «tasti 1–9 visibili», «opzioni da 44 px», «nota in riga con Chiarisci». |
| SD-010 | attivo, approvato (F4, F8) | L'implementazione usa come fonte vincolante la versione congelata, la sua specifica e la regola di traduzione. Ogni passaggio a un subagente le cita; un registro in prosa non le sostituisce. | Un subagente che implementa le carte riceve la 5D congelata e le righe della specifica che gli spettano. |
| SD-011 | attivo, approvato (F4, F8) | Fine dell'implementazione: confronto affiancato fra prototipo congelato e app per ogni riga della specifica. Il lavoro è «fatto» solo se ogni riga è soddisfatta o esclusa dall'utente; le righe non provabili restano visibili come non verificate. | Implementata la 5D: il confronto segnala «tasti 1–9 assenti» prima della consegna, non il giorno dopo. |
| SD-012 | attivo, approvato (F3, F8) | Prima della prima versione su una schermata esistente l'agente fa l'**inventario** dei controlli, stati e indicazioni di quella schermata dai sorgenti (e dallo screenshot, se c'è). Il prototipo li contiene tutti oppure dichiara quali toglie. | Ridisegno del composer: il prototipo include ruolo, ragionamento e logo del provider senza che l'utente li elenchi. |
| SD-013 | attivo, approvato (F3, F8); sostituisce in parte ANT-008 | L'agente guarda ogni versione renderizzata e la confronta con le regole di design e con la richiesta prima di presentarla. Restano vietati browser, server e screenshot esterni. | La prima versione non arriva con radio grezzi o caselle minuscole che l'utente deve far notare. |
| SD-014 | attivo, approvato (F8) | La superficie si apre nella colonna centrale e si può staccare in una finestra propria, per esempio su un altro schermo, senza perdere versioni, note o stato della demo. | Confronto 5 contro 5D staccato sul secondo monitor mentre la chat resta nella finestra principale. |
| SD-015 | attivo, approvato (F9, F10, F11) | **Dove vivono le versioni, a scelta per progetto.** **C (predefinita):** archivio di Studio fuori dal progetto; la cartella del progetto non viene mai toccata. **A (opzione):** l'utente sceglie una cartella del progetto o ne crea una nuova; lì Studio scrive sempre l'**ultima versione** di ogni design, leggibile anche a progetto chiuso in Studio. In A le versioni intermedie stanno nel repository del progetto su un riferimento riservato (`refs/studio/design/<nome>`): non è un ramo, non compare come scheda sotto la barra dei progetti, non entra nella storia leggibile, non tocca ciò che l'utente ha preparato per il commit e non esegue gli hook del progetto. Studio non committa la cartella scelta: la cartella entra nella storia solo quando l'utente la committa. Le corsie dello stesso progetto vedono le stesse versioni. Nessun limite di spazio (F11). In A e in C le versioni arrivano sulla macchina abbinata con la sincronizzazione delle copie; non vanno da sole sul remoto: in A ci arriva l'ultima versione quando l'utente committa la cartella. Se due macchine creano versioni dello stesso design, si tengono entrambe le storie, senza perdere versioni. | Progetto ASP.NET con Git: dieci versioni della coda non aggiungono commit né schede; `design/coda/` contiene l'ultima versione, apribile dopo aver chiuso Studio; un solo commit dell'utente la porta nella storia. Progetto firmware in C: nessun file compare nella cartella del progetto. Tre versioni fatte sul Mac compaiono sul PC abbinato. |
| SD-016 | attivo, chiesto dall'utente il 2026-12-25 («secondo me sia design che anteprime dovrebbero essere solo delle schede come fosse il file aperto, la barra dei file deve restare»); implementato, da verificare nell'app; precisa SD-014 | Nella colonna centrale ogni design aperto è una scheda accanto ai file ([anteprima.md](anteprima.md), ANT-018…021). Scegliere un altro design dal selettore cambia il design della scheda, senza doppioni. Zoom e versione restano passando fra le schede; la scheda nascosta non interroga l'archivio. Staccando il design in finestra la scheda si chiude. | Design aperto, si passa a un file e si torna: stessa versione e stesso zoom. |
| SD-017 | attivo, approvato (F14, F15); precisa SD-004 | Una **versione** è il risultato di una richiesta dell'utente, con numero, titolo breve e tavole cambiate. I salvataggi intermedi restano nell'archivio ma non nell'elenco. L'elenco è un popover, da cui si apre, si confronta, si rinomina e si torna alla chat. Le varianti sono tavole vicine nella stessa versione. | I 127 salvataggi del 2026-12-25 diventano 5 versioni; la V2 mostra le tavole Tern. |
| SD-018 | attivo, approvato (F13, F16) | Le tavole si vedono in una griglia; un clic ne apre una a dimensione leggibile, le frecce passano alla successiva. Un'etichetta distingue «Si può provare» da «Solo da guardare». La tavola mantiene la propria identità quando l'agente la riscrive. | 17 tavole: nomi leggibili senza sovrapporsi, chiaro e scuro vicini; un clic apre il prototipo già utilizzabile. |
| SD-019 | attivo, approvato (F17); sostituisce SD-006 | Un prototipo può dichiarare le sue **opzioni**. «Porta in chat» prepara nel composer versione, tavola e stato completo delle opzioni con lo spazio per il feedback, conserva la bozza e non invia. Il clic nel prototipo usa sempre il prototipo. Le scelte restano salvate con la versione. | T1 accesa e T2 spenta: il messaggio elenca entrambe e il cursore è su «Il mio feedback». |
| SD-020 | attivo, approvato (F18); precisa SD-007 e SD-005 | La versione che si sta provando non si ricarica quando ne arriva una nuova: Studio lo segnala e offre «Apri» o «Affianca», con le due versioni utilizzabili una accanto all'altra. | Opzioni cambiate sulla V3, arriva la V4: la V3 resta com'è e la V4 si affianca. |
| SD-021 | attivo, approvato (F16) | L'agente decide quali tavole sono interattive. «Rendi interattiva» su una tavola ferma affida il lavoro a un agente a parte, con contesto; la tavola è «In lavorazione» e la chat resta libera. La stessa tavola diventa interattiva, senza copie. Due agenti non si sovrascrivono. | Chat ferma: «Rendi interattiva», si continua a scrivere all'agente principale; arriva la versione con la chat provabile. |
| SD-022 | attivo, approvato (F20) | La guida di design arriva all'agente dagli strumenti. Priorità: richiesta e preferenze dell'utente; `DESIGN.md` e `PRODUCT.md` correnti; stile reale del progetto; fallback di Studio (base neutra ispirata a shadcn/ui, qualità dalle linee guida di Vercel, carattere dalla skill di Anthropic quando serve; convenzioni native per app native). Il fallback si dichiara. | Progetto con `DESIGN.md`: l'agente ne riceve percorso e indice, mai la copia vecchia; progetto vuoto: base neutra dichiarata. |
| SD-023 | attivo, approvato (F21) | Dopo un'approvazione l'agente propone, senza farlo da solo, di aggiornare o creare `DESIGN.md` e `PRODUCT.md` e di rimuovere `.omp/preview.md` se è superato, salvandone le modifiche dell'utente. | Approvata la grafica 2.0: proposta con cosa cambierebbe in ciascun file. |
| SD-024 | attivo, approvato (F19); sostituisce la scelta predefinita di ANT-001 e ANT-003 | Studio Design è la prima scelta per mockup, prototipi e anteprime. Un design completo si crea con una sola chiamata. `studio_preview` resta come riserva e segue la stessa guida. | «Fammi un'anteprima della card»: l'agente usa Studio Design. |
| SD-025 | attivo, approvato (F22) | Una versione già letta non si rilegge dall'archivio; precedente e successiva si preparano in anticipo. Il numero di versione cambia al clic. La tavola vecchia resta visibile finché la nuova è disegnata. | V5 → V4 → V5 su un design da 2,6 MB: nessuna tavola vuota e il ritorno è immediato. |
| SD-026 | attivo, approvato (F22); precisa SD-007 e SD-020 | Le tavole delle ultime 3 versioni guardate restano vive: tornandoci campi, menu, scorrimento e opzioni sono come lasciati. «Ricomincia» riporta la tavola interattiva allo stato iniziale. | Due campi compilati sulla V3, si guarda la V2, si torna: i campi sono compilati; «Ricomincia» li svuota. |
| SD-027 | attivo, approvato (F22) | Fra due versioni le tavole uguali restano ferme, le cambiate sfumano (circa 180 ms), le nuove entrano, le tolte escono, le altre scivolano al loro posto. Cambi in rapida successione e movimento ridotto: scambio netto. | V4 → V5 con una tavola cambiata su cinque: si muove solo quella. |
| SD-028 | attivo, approvato (F22) | In griglia la versione nuova dell'agente arriva da sola e si segnala: il bordo delle tavole cambiate si accende per un momento, lo zoom regolato dall'utente non cambia. Con una tavola aperta vale SD-020. | Griglia sulla V3 ingrandita dall'utente, arriva la V4: stessa inquadratura, tavole cambiate riconoscibili. |
| SD-029 | attivo, approvato (F22); precisa SD-018 | Una tavola si apre crescendo dal suo posto nella griglia (circa 240 ms) e vi torna alla chiusura; fra tavole solo una dissolvenza breve. «Adatta» e pulsanti di zoom sono morbidi, rotella e trascinamento diretti. | Clic su una tavola in basso a destra: cresce da lì; chiudendo torna lì. |
| SD-030 | attivo, approvato (F22) | Approva, rinomina, specifica, archivio e «Porta in chat» mostrano attesa ed esito sul controllo usato; un errore resta visibile e si può riprovare. | Rinomina non riuscita: il testo scritto resta nel campo con l'errore accanto. |
| SD-031 | attivo, approvato (F23, F26: «A, lo scavo»; F27) | Studio distingue una versione su cui l'agente sta ancora lavorando da una finita e indica le tavole in lavorazione. Una tavola in costruzione è pietra in caratteri, scavata solo dove il contenuto esiste davvero: nessun avanzamento finto. | La V5 compare in griglia mentre il turno è in corso: si vede che non è finita, e quali parti mancano. |
| SD-032 | attivo, approvato (F24, F25: struttura A con versione e tavola invertite) | La barra ha tre zone: a sinistra la versione con le sue frecce, al centro la tavola, a destra le azioni, con Affianca e Approva in vista. Lo zoom sta sulla tela; le frecce fra tavole stanno ai lati della tavola aperta. | Le frecce delle versioni non si confondono con quelle delle tavole e non si spostano quando cambia il titolo. |
| SD-033 | attivo, chiesto dall'utente (F25); sostituisce in SD-016 «Scegliere un altro design dal selettore cambia il design della scheda» | Ogni design è una scheda propria della colonna dell'editor, col suo nome. Il selettore interno non c'è più; gli altri design si aprono da «…» o con `/design <id>`. | Due design aperti: due schede; l'agente aggiorna il primo e il secondo resta com'era. |
| SD-034 | attivo, chiesto dall'utente (F26); precisa SD-018 | Con una tavola aperta, il doppio clic fuori dalla tavola torna a tutte le tavole. Frecce ed Esc funzionano anche col fuoco nel prototipo, se il prototipo non li usa; una combinazione dedicata funziona anche mentre si scrive. | Si scrive in un campo del prototipo: la combinazione passa alla tavola successiva, la freccia muove il cursore. |
| SD-035 | attivo, chiesto dall'utente (F27); estende SD-021 | Più subagenti lavorano insieme sullo stesso design, su tavole diverse o su parti diverse della stessa tavola interattiva, dentro la stessa versione. Nessun lavoro si perde in silenzio: chi scriverebbe sopra ad altri viene fermato. | Quattro subagenti scrivono testata, elenco, dettaglio e composer della stessa tavola: alla fine ci sono tutti e quattro. |
| SD-036 | attivo, chiesto dall'utente (F27); precisato da SD-040 | Costruire una tavola costa all'agente il meno possibile: stili comuni scritti una volta per design, HTML letto da un file, parti riscritte da sole. A parti solo per tavole nuove o rifatte in buona parte; mai per i ritocchi. Vedere la costruzione non deve rallentarla. | Quattro tavole con lo stesso stile: lo stile si scrive una volta, non quattro. |
| SD-037 | attivo, approvato (F28) | **Prima la bozza.** Quando si sceglie fra varianti, l'agente pubblica subito tavole semplici e si ferma. Interazioni e rifiniture solo sulla variante scelta; se il giudizio riguarda un movimento, è interattivo solo quel pezzo. | «Fammi delle varianti del selettore»: arrivano bozze confrontabili, l'agente chiede quale e non rifinisce le altre. |
| SD-038 | attivo, approvato (F28); rafforza SD-009 | **Codice dopo la scelta.** Finché l'utente sta scegliendo, il codice dell'app non si tocca. Se un messaggio chiede disegno e codice, prima arrivano le tavole; di una modifica estesa l'agente dice quanto tocca e aspetta. Scelta la variante, scrive la specifica prima di implementare. | «Togli i contorni ovunque e fammi nuove varianti»: prima le varianti, poi «i contorni toccano 94 file, procedo?». |
| SD-039 | attivo, approvato (F28); completa SD-013 | **Prove dentro Design.** L'agente prova una tavola interattiva con clic, testo, tasti, puntatore, trascinamento e scorrimento, ne misura gli elementi e ne vede le immagini, anche a metà di un'animazione, senza browser e senza togliere il fuoco all'utente. | Sul selettore: clic sulla ricerca, «gpt 6», immagine a 90 ms, freccia giù, Invio: esito e immagini in una chiamata. |
| SD-040 | attivo, approvato (F28); precisa SD-031 e SD-036 | **Design aperto dall'inizio.** La scheda si apre quando l'agente comincia a scrivere, anche per un design nuovo. Le tavole nuove si scrivono direttamente nello strumento, non in un file; i file servono per i ritocchi. | Primo design di un progetto: la scheda compare con la pietra mentre l'agente scrive; se si interrompe, la scheda vuota si chiude. |
| SD-041 | attivo, approvato (F28) | **Niente doppio lavoro nel browser.** L'apertura nel browser dell'agente di una tavola, o della sua bozza su file, viene fermata con l'indicazione dello strumento da usare. Il browser resta libero per l'app vera e per i siti. | `browser.open` su `/tmp/picker/A.html` dopo averla pubblicata: fermato; su `http://localhost:5173`: passa. |
| SD-042 | attivo, approvato il 2026-12-29 («ok facciamolo», proposta di conservare le lavagne recenti) | Al cambio di progetto le ultime tre lavagne restano pronte. Quelle nascoste sospendono i controlli; al ritorno si aggiorna solo ciò che è cambiato. Chiudere una scheda libera la sua lavagna. | A → B → A: stessa tavola, zoom e stato interattivo senza ricaricamento. Se A è cambiata, compare la nuova versione. Alla quarta lavagna si libera la meno recente senza chiuderne la scheda. |
| SD-043 | attivo, approvato (F31) | **Zoom.** `Ctrl/Cmd`+rotella e pizzico ingrandiscono in modo graduale (circa 12% a scatto del mouse) tenendo fermo il punto sotto il puntatore, in griglia, con una tavola aperta e sopra un prototipo interattivo che non usa quei gesti. | Tavola interattiva aperta: rotella con `Ctrl` su un pulsante del prototipo; il pulsante resta sotto il puntatore. |
| SD-044 | attivo, approvato (F31) | **100% e adattato.** Il clic sulla percentuale e `Ctrl/Cmd+0` alternano 100% e adattato; da un'altra scala portano al 100%. «Adatta» riempie lo spazio: a larghezza se la tavola è più larga, altrimenti intera, anche oltre il 100%. `Ctrl/Cmd` con `+` e `−` ingrandisce e riduce. `Ctrl/Cmd+1`, proposto nel modulo per il 100%, resta ai progetti. | Tavola piccola al 100%: un clic la ingrandisce fino a riempire lo spazio, un altro la riporta al 100%. |
| SD-045 | attivo, approvato (F31) | **Trascinamento.** `Spazio` o il tasto centrale trascinano la griglia e la tavola aperta. `Spazio` resta a campi, controlli e pulsanti che lo usano. | Tavola al 200%: `Spazio` e trascinamento scoprono l'angolo in basso; in un campo del prototipo `Spazio` scrive uno spazio. |
| SD-046 | attivo, approvato (F31) | **Limiti.** In griglia la rotella scorre e la vista non esce dalle tavole; si può attraversare lo spazio fra una e l'altra. | Scorrendo a lungo verso destra un bordo della griglia resta visibile. |
| SD-047 | attivo, approvato (F31); precisa SD-005 e SD-020 | **Versioni affiancate.** Le due tavole scorrono insieme e restano sullo stesso punto anche ingrandendo. | V2 e V3 affiancate: scorrendo l'una, l'altra mostra la stessa zona. |
| SD-048 | attivo, 2026-12-30; precisa SD-009 e SD-038. Utente: «se io scrivo in chat che è approvato, di procedere con l'implementazione […] segnare approvato il design del discorso» | L'agente registra il via libera esplicito in chat sulla versione discussa e conferma la relativa specifica senza un secondo clic. Resta disponibile la conferma manuale. | Dopo C2, «ok perfetto implementa» approva quella versione e permette di partire. Un apprezzamento, una richiesta di modifiche o una versione diversa non ereditano il consenso. |

Verifica SD-048, 2026-12-30: `test/design-versions.test.ts` supera l'approvazione di V1 con V2 presente, il rifiuto della citazione assente e della revisione estranea. Archivio reale «Messaggi in attesa» V4 aggiornato tramite `DesignStore`: `get_version_history` restituisce `approved: true`, `get_spec` restituisce `confirmedByUser: true`. L'estensione già caricata nella sessione non espone ancora il nuovo parametro.

### Componenti nella tavola (31/12/2026)

Fonte: richiesta «se l'agente ha già il codice di un componente in svelte lo possa far renderizzare in un colpo su design […] Stessa cosa per react» e approvazione «ok allora facciamolo! […] più facile e leggero possibile per l'agente dando la maggior fedeltà nella visualizzazione». Estensione di SD-002 e SD-040: si può partire direttamente dai sorgenti; la tavola resta una pagina HTML isolata, senza avviare l'app.

- SD-049 — Attivo, approvato. In una pubblicazione si possono mescolare HTML, componenti Svelte 5 e React JSX/TSX, da percorso o codice, con proprietà. Scenario: mostrare il logo reale e provare un pulsante TSX senza riscriverli.
- SD-050 — Attivo, approvato. Import locali, tema, risorse e varianti in memoria, anche per fornire dati e servizi di prova espliciti. Scenario: due varianti dello stesso componente con un figlio diverso, senza modifiche nel progetto; segnalare import mancanti senza pubblicare una versione incompleta.
- SD-051 — Attivo, approvato. Conservare il risultato compilato per versione, riusare il lavoro fra varianti, non eseguire configurazioni o codice del progetto nell'agente. Scenario: riaprire V1 dopo aver cambiato il sorgente, interagire con la versione originale e confrontarla con V2.

Verifica 31/12/2026 — SD-049…051 implementati. In Bun, `publish_boards` del bundle distribuito ha pubblicato quattro tavole in un archivio isolato. In WebKit, `frameSource` in iframe `sandbox="allow-scripts"`: `BrandMark` e `StatusMark` reali con `studio.css`, clic da «In corso» a «Finito» con spunta Lucide da 16 px; seconda variante indipendente, contatore React TSX da 3 a 4 e sostituzione in memoria visibile. `test/design-versions.test.ts` verifica il ripristino senza il file figlio e la pubblicazione atomica; `test/design-component-{files,svelte}.test.ts` coprono risoluzione, confini ed errori. Non verificato il caricamento in una nuova sessione desktop.

- SD-052 — Attivo, 2027-01-01, richiesta e scenario BRW-013 in [browser-studio.md](browser-studio.md). Nella colonna centrale si può passare dalla tavola al percorso della chat o affiancarli senza ricaricare il prototipo.

Verifica 2027-01-01 — SD-052: confronto e aggiornamento degli scatti superati in WebKit con transcript simulato. Prova e limiti in BRW-013.

## Cutover

Approvato il 2026-12-21 (F8). Nessuna rimozione; la sostituzione parziale di ANT-008 ha avuto conferma dedicata.

| ID esistente | Esito | Destinazione o motivo |
|---|---|---|
| ANT-001, ANT-002 (`.omp/preview.md` creato e modificabile) | spostato | Regole di design di Studio Design; affiancate dalla regola di traduzione (SD-003). |
| ANT-003 (leggere le regole prima della prima anteprima) | spostato | Vale per entrambi i ritmi. |
| ANT-004 (partire dal reale, Attuale/Proposta) | spostato, rafforzato | Diventa SD-012 (inventario obbligatorio). |
| ANT-005, ANT-006, ANT-007 | spostati | Invariati. |
| ANT-008 (nessun browser, server o screenshot per controllare) | **sostituito in parte** da SD-013 | Resta il divieto di browser e server; l'agente guarda la propria versione con lo snapshot interno. Confermato il 2026-12-21. |
| ANT-009, ANT-010 (esito, errori, snapshot) | spostati | Base di SD-013 e delle miniature di SD-004. |
| ANT-011 (HTML con token, React+Tailwind senza token) | spostato | Compatibile con SD-002: il risultato resta una pagina HTML. |
| ANT-012 (Ctrl+Tab dall'anteprima) | spostato | Vale per la nuova superficie. |
| R-LAB-01 (ricognizione autonoma) | spostato | Ritmo dedicato; nel rapido la fa la chat stessa. Base di SD-012. |
| R-LAB-02, R-LAB-03 (brief come Piano approvato, due strade) | spostati | Solo ritmo dedicato. |
| R-LAB-04 (intervista e screenshot manuale) | spostato | Entrambi i ritmi. |
| R-LAB-05, R-LAB-06 (ricette, autori distinti delle varianti) | spostati | Base di SD-008. |
| R-LAB-07 (identità del progetto ospite) | spostato | Ritmo dedicato. |
| R-LAB-08 (bozze libere) | spostato | Prototipi senza progetto. |
| R-LAB-09 (revisione del brief dalla Principale) | spostato | Ritmo dedicato. |
| Esclusioni del Laboratorio (niente app reale, niente backend, screenshot solo dall'utente) | mantenute | Coerenti con SD-002. |

### Revisione del 2026-12-26

| ID | Esito | Destinazione o motivo |
|---|---|---|
| SD-004 | mantenuto, precisato | SD-017: una versione per richiesta, salvataggi conservati ma nascosti. |
| SD-005 | mantenuto | SD-020: anche «Affianca» e tra varianti. |
| SD-006 | **sostituito** | SD-019. Conferma dedicata del 2026-12-26 (F17). |
| SD-007 | mantenuto, precisato | SD-020. |
| SD-003, SD-008…SD-013 | mantenuti | Si completa ciò che manca. |
| ANT-001, ANT-002, ANT-003 | sostituiti in parte | SD-022: Studio non crea più `.omp/preview.md`; un file esistente resta dell'utente. |
| `studio_preview` | mantenuto come riserva | SD-024. |

## Domande aperte

- ~~Dove si conservano le versioni nel progetto, quanto spazio, se viaggiano verso remoto e macchina abbinata.~~ Risolte il 2026-12-21 da SD-015 (F9, F10, F11).
- ~~Formato della regola di traduzione e della specifica.~~ Risolta il 2026-12-21 (F12): Markdown con righe numerate e ID stabili, scritto e mantenuto dall'agente.
- SD-001: il ritmo dedicato in una corsia propria, con passaggio dal rapido, non è ancora implementato. L'archivio è comune a tutte le corsie e SD-021 copre il lavoro in parallelo su una tavola.
- S11 (prova senza rete e senza font esterni): resta in coda, dentro la superficie, dopo il primo rilascio.
- Disegno a mano (M651) e lavagna a due mani (M655): rinviati a dopo il primo rilascio (F8).

## Verifiche

### Prova tecnica su OpenPaper (2026-12-21, corsia wt-4, commit `7e6e7274`, `666447af`)

Esplorazione, non verifica: nessun requisito si chiude con questa prova.

- **Nucleo:** `packages/core` di OpenPaper (MIT, commit `e679421`) copiato intatto in `vendor/openpaper-core/`, aggiornabile con `scripts/openpaper-sync.mjs` (prova a secco e `--apply` provati su un commit upstream simulato).
- **SD-002:** la 5D renderizzata, importata come livelli, conserva i testi (tranne le `<option>` non scelte) e l'aspetto, ma perde i controlli nativi (26 → 0), gli stati CSS (33 → 0), i token (`var()` risolti, 193 → 0) e lo script. La 5D intera gira come livello Embed in un iframe sandbox: tela (livelli) e prova (interattiva) convivono sulla stessa tela. Prova: `test/design-roundtrip.test.ts`, pagina `/design-prova` con `npm run dev`.
- **SD-004:** due scritture producono due commit leggibili e la versione precedente si riapre com'era (`test/design-tools.test.ts`). La prova usava un repository dentro `.omp/design/<nome>/`, posizione superata da SD-015.
- **SD-013:** `get_screenshot` ottiene l'immagine dallo snapshot di `studio_preview` con Studio in esecuzione (764 ms). Limiti: l'immagine ha la misura della finestra di anteprima, non della tavola; l'anteprima si apre anche all'utente.

### Base tecnica in corsia (2026-12-21, corsia wt-4, commit `383296d6`)

Non chiude requisiti: manca la superficie e la prova sul percorso reale in Studio.

- **SD-015:** archivio A e C su `refs/studio/design/<nome>`. Test `test/design-tools.test.ts`: in A nessun commit nella storia, nessun ramo, preparazione dell'utente e hook intatti, ultima versione nella cartella scelta, corsie con le stesse versioni; in C progetto non toccato. Prova con un agente omp reale e lo Studio in esecuzione: due versioni nell'archivio di Studio, snapshot ricevuto, progetto senza modifiche.
- **SD-002:** le proprietà di `:root` diventano token del documento (16 nella 5D); i `var()` restano nei livelli (`test/design-roundtrip.test.ts`).
- **SD-013:** l'anteprima cattura la tavola alla sua misura e restituisce le misure dei livelli (provato nel browser con l'harness; nello Studio installato arriva con la prossima build).

### Implementazione in corsia (2026-12-21, corsia wt-4, commit `e04df168`)

Implementati, da verificare dentro Studio installato dopo il merge e la Nightly: SD-004 (galleria delle versioni, versione vecchia riaperta dalla storia), SD-005 (confronto affiancato alla stessa scala con divisore), SD-013, SD-014 (finestra staccata), SD-015 (scelta dell'archivio nella superficie, versioni sulla macchina abbinata con la sincronizzazione delle copie). Ritmo rapido di SD-001: l'agente apre Studio Design nella corsia in cui lavora; `/design` lo apre a mano. Prove: `npm run verify:nightly` verde; test `design-tools`, `design-roundtrip`, `lanes-surfaces`, Rust `design::tests` e `copies::tests::design_*`; superficie provata nel browser su un archivio in memoria (`/design-prova`).

Non ancora implementati: SD-001 passaggio da rapido a dedicato, SD-003, SD-006, SD-007, SD-008, SD-009, SD-010, SD-011, SD-012.

Nessun requisito verificato: tutti approvati, non ancora implementati.

2026-12-24, correzioni prima della 1.12.0 (utente: «correggi pure tutto, non solo i più gravi, ma anche tutti gli altri problemi che hanno trovato») — SD-013: la superficie si apre da sola solo dopo che l'agente ha ottenuto il render con `get_screenshot`. SD-015: ogni sottomodulo ha la propria identità; gli altri repository conservano quella di prima. Prova: test Rust `design` e test frontend; Studio installato non provato.

2026-12-25, SD-016 — implementato. Prova: test `lanes-surfaces` e pagina vera in WebKit headless con archivio simulato (scheda, barra strumenti, nessuna interrogazione da nascosto). Zoom e versione su una tela vera, distacco e `/design` non provati in Studio installato.

### Revisione in corso d'opera (2026-12-26, Principale, non committata)

Implementati, **da verificare in Studio installato**: SD-003, SD-005, SD-007…SD-013, SD-017…SD-024. Nessun requisito chiuso.

| Requisiti | Scenario e risultato | Prova |
|---|---|---|
| SD-017 | Archivio reale del 2026-12-25: 127 salvataggi → 5 versioni; tavole nuove/cambiate/tolte 13/0/0, 2/5/0, 4/9/2, 0/5/0, 0/1/0. Superato. | Lettura dell'archivio con i comandi Rust e l'estensione; `test/design-versions.test.ts`, Rust `design::tests` |
| SD-018, SD-019, SD-020, SD-005 | Superficie vera in WebKit su archivio in memoria: griglia, apertura, opzioni cambiate e testo scritto, arrivo della V4 e «Affianca». Opzioni e testo della V3 intatti, messaggio completo. Superato. | `/design-prova?dal-vivo`; `test/design-layout.test.ts` |
| SD-021 | Agente omp 19.8.14 vero, in sola lettura, con gli stessi argomenti di `rpc_open`: tavola ferma → interattiva con lo stesso id, V2 titolata, nessuna modifica al progetto, 20 s. Superato. L'avvio dal pulsante non è provato. | Script temporaneo rimosso; `test/design-versions.test.ts` |
| SD-009…SD-011 | Righe, prova obbligatoria per «presente», conferma e corsa fra utente e agente. Superato nei test; revisione e conferma nella superficie vera. | `test/design-versions.test.ts`, Rust `design::tests` |
| SD-022, SD-023 | Documenti correnti usati, copia vecchia ignorata, progetto vuoto → base di Studio. Superato. | `test/design-versions.test.ts` |

**R-MI-94:** l'agente a parte di SD-021 non è una seconda esecuzione sul ramo. Legge il progetto senza poterlo modificare, scrive solo nell'archivio dei design e non prende né libera il blocco del progetto.

### Rifinitura (2026-12-28, Principale, non committata)

Nessun requisito chiuso: manca la prova in Studio installato, con il server di anteprima e un archivio vero.

| Requisiti | Scenario e risultato | Prova |
|---|---|---|
| SD-025, SD-026 | Superficie vera in WebKit su archivio in memoria (tre versioni, dieci tavole): testo e opzione cambiati nel Composer sulla V3, V2 e ritorno. Zero iframe ricaricati, nessuna tavola vuota in alcun fotogramma, testo e opzione conservati; «Ricomincia» ricarica solo quella tavola e la azzera. Superato. | `/design-prova`; `test/design-layers.test.ts`, `test/design-reader.test.ts` |
| SD-027 | Sei cambi di versione a 45 ms l'uno dall'altro: arriva sull'ultima scelta, nessuna tavola vuota. Superato. Aspetto della dissolvenza da giudicare a occhio. | `/design-prova` |
| SD-029 | Apertura di una tavola dalla griglia: cresce dal suo posto senza ricaricarsi. Superato. | `/design-prova` |
| SD-031 | Turno simulato nella superficie vera, in WebKit: scheletro in pietra, parti scavate fuori ordine e due insieme, tavola in arrivo, interruzione, fine. Etichette con numeri reali, Approva spento fino alla fine. Superato. L'anteprima in arrivo dentro l'app Tauri non è provata. | `/design-prova?scavo=passi`; `test/design-construction.test.ts`, `test/design-excavation.test.ts`, `test/design-working.test.ts`, `test/design-live-build.test.ts` |
| SD-032, SD-033, SD-034 | Barra in italiano da 520 a 1400 px senza sovrapposizioni; tasti e doppio clic col fuoco nel prototipo. Superato. Più schede insieme e finestra staccata nell'app: non provate. | `/design-prova`; `test/lanes-surfaces.test.ts`, `test/design-versions.test.ts` |
| SD-035, SD-036 | omp 19.8.15 vero in un progetto temporaneo: scheletro con stili comuni, quattro subagenti su quattro parti della stessa tavola, titolo finale. Una sola versione, nessuna parte persa, segnale tolto alla fine, 4 min 35 s. Argomenti di `publish_boards` arrivati in 545 pezzi. Un subagente ha ristilizzato il contenitore della sua parte e coperto un'altra zona: ora lo strumento lo segnala. Superato per l'unione delle parti. | Prova del 2026-12-28 con estensione isolata; `test/design-parallel.test.ts` |

### Design come dialogo (2026-12-28, Principale, non committata)

Nessun requisito chiuso: manca la prova in Studio installato con un agente vero.

| Requisiti | Scenario e risultato | Prova |
|---|---|---|
| SD-039 | In WebKit, nello stesso iframe sandbox dell'app: C1 vera del selettore modelli (clic, «gpt», immagine a 60 ms, «gpt 6», freccia, Invio) in 5,3 s; pagina di controllo con tastiera, Tab, menu a comparsa, dialogo, trascinamento, scorrimento, elemento coperto e disabilitato. Il fuoco resta nel campo di chi scrive. Superato. Cattura normale uguale a prima. Con la finestra di Studio coperta: non provato. | `test/design-trial.test.ts`; prova manuale con l'harness |
| SD-040 | Design non ancora in archivio: la tavola si vede mentre arriva, diventa V1 al salvataggio; scrittura interrotta: la scheda si chiude. Superato sulla superficie. L'apertura dalla chat dentro l'app non è provata. | `/design-prova?nuovo`; `test/design-construction.test.ts` |
| SD-041 | Bozza in cartella temporanea e render fermati, anche con percorso composto; `localhost`, siti e HTML del progetto passano. Superato. | `test/design-trial.test.ts` |
| SD-037, SD-038 | Regole nella guida, nella descrizione di `publish_boards` e nel suo esito quando pubblica varianti. Dipendono da come l'agente le segue: da osservare nell'uso. | `test/design-trial.test.ts` (solo l'esito) |
| SD-031 (F29) | Versione pubblicata e modulo `ask` aperto nello stesso giro: il segno sparisce all'apertura, non torna con la risposta, torna col salvataggio successivo. Superato con le estensioni vere e un modulo simulato (2026-12-29). In Studio installato non provato. | `test/design-working.test.ts` |

### SD-017 (F30) — 2026-12-29

Superato con estensione e archivio Git reali, messaggi di sessione simulati: V1 → risposta → V2 con due salvataggi → risposta differita → V3. Errori, scadenze e risvegli automatici non separano i salvataggi. Il segno di lavoro riparte sulla nuova versione. Prove: `test/design-versions.test.ts`, `test/design-working.test.ts`. Non verificato in Studio installato.

### SD-043…SD-047 — 2026-12-30

Nessun requisito chiuso: manca la prova in Studio installato, con un mouse e un trackpad veri. Prove su `/design-prova` e `test/design-navigation.test.ts`.

| Requisiti | Scenario e risultato |
|---|---|
| SD-043 | Chromium: uno scatto da 100 porta la griglia dal 37% al 42% col punto fermo; sul prototipo Composer, dal 100% al 400%, sotto il puntatore resta lo stesso pixel della tavola. WebKit: pizzico con eventi simulati in griglia e in lettura, punto fermo. Superato. Pizzico sopra un prototipo e gesto reale: non provati. |
| SD-044 | Chromium: clic alternati 37% ↔ 100% in griglia e 100% ↔ 193% sul Composer; `Ctrl+0` anche col fuoco nel prototipo. Superato. |
| SD-045 | Chromium: `Spazio` e tasto centrale in griglia, sopra le tavole e nel prototipo; la tavola non si apre al rilascio e nel campo si scrive «a b». Superato. |
| SD-046 | Chromium: 30.000 px di scorrimento a destra, l'ultima tavola resta visibile. Al 400% si raggiunge ogni tavola (test). Superato. |
| SD-047 | Chromium: V3 e V2 affiancate, scorrimento e zoom da entrambi i lati, stessa posizione; a fine corsa la tavola più lunga prosegue. Superato. |

### SD-042 — 2026-12-29

Chromium, banco `/design-prova` con archivio in memoria: A → B → A conserva lo stesso iframe Composer, zoom 100% e testo digitato. Dopo C e D restano tre lavagne, esce B; chiudendo A si libera il suo iframe. Con `?scavo=passi`, A nascosta resta a V1 e mostra V2 con «Dettaglio» al ritorno. Superato sul banco (`designProject`, `designClose`, `scavo.salvata`); cambio dalla barra progetti dell'app installata non verificato.
