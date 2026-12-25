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
| SD-006 | attivo, approvato (F8) | Più note e voti sullo stesso fotogramma, numerati in modo coerente, modificabili, riordinabili ed eliminabili; partono in un solo messaggio legato alla versione su cui sono state scritte. | Tre riquadri sulla 5C e un voto «tieni» sulla rapida: un messaggio con immagine annotata; se nel frattempo è arrivata la 5D, Studio lo dice (S09, S62). |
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

## Domande aperte

- ~~Dove si conservano le versioni nel progetto, quanto spazio, se viaggiano verso remoto e macchina abbinata.~~ Risolte il 2026-12-21 da SD-015 (F9, F10, F11).
- ~~Formato della regola di traduzione e della specifica.~~ Risolta il 2026-12-21 (F12): Markdown con righe numerate e ID stabili, scritto e mantenuto dall'agente.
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
