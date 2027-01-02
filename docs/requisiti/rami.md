# Rami (branch, worktree, colonna Git) — registro dei requisiti

## Stato del documento

Requisiti approvati il 2026-12-13 nella conversazione che avvia la revisione della gestione dei rami. Implementazione in corso nella stessa conversazione; nessuna verifica sul percorso reale ancora registrata.

Supera, per la gestione dei rami: la decisione R27 punto 5 (avviso dal terzo agente simultaneo), la parte di R31 sul soft-cap, la vista Git del popover di progetto (TPR-018…022 di `tab-progetti.md`, ridotti a riepilogo) e il modello «corsia = worktree» di ARCHITECTURE §5.4. Le corsie del Laboratorio restano come sono.

## Fonte

Utente, 2026-12-13: «dobbiamo revampare la gestione branch git su studio, perché non sopporto che ci sia differenza tra branch di git e le pill dei worktree, facciamo pure così: ogni branch è una pill nella barra dei rami, che sia un worktree o un semplice branch: al lato pratico tanto non cambia nulla, il filetree può funzionare tenendo le differenze del ramo rispetto alla sua base, possiamo quindi rivedere anche la colonna Git per ristrutturarla meglio, mostrare informazioni e soprattutto azioni rilevanti rispetto al ramo dove sono, se ci sono file modificati da committare e renderlo semplice, se c'è da pullare o pushare, fare merge o pr. togliamo pure il limite di 3 rami, diamo libertà ad averne quanti se ne vuole. […] la multi-istanza, repo remote, repo locali devo poter fare tutto super professionale, prendi riferimenti da altri ADE».

Utente, stessa data: «hai pieno accesso a tutto l'intero codice […] se c'è roba che dici "prima facevamo così, quindi bisognerebbe modificarlo", modificalo pure».

Scelte dell'utente nella stessa data, via `ask` (dopo l'analisi in `local://git-revamp/`, riferimenti a JetBrains, Tower, Fork, GitKraken, VS Code, GitHub Desktop, Conductor, Graphite): clic = checkout se sicuro altrimenti worktree; barra = rami vivi più pannello completo; commit semplice con messaggio proposto dall'AI; pull fast-forward e scelta esplicita se divergono; PR GitHub completa, altri provider via pagina web; dopo il merge chiedere subito se eliminare il ramo; rinomina pill = rinomina ramo; `corsia_avvia` accetta un ramo esistente; rimozioni confermate (sotto).

## Requisiti

| ID | Stato | Requisito | Scenario concreto |
|---|---|---|---|
| RAM-001 | attivo | Ogni ramo git è una pill della barra dei rami. Worktree o checkout principale sono un attributo della pill (la sua cartella), non un tipo diverso. | Repo con `main` nella copia principale, `feature/x` senza cartella e `omp/lane-wt-2` in worktree: tre pill dello stesso tipo, con il badge della cartella. |
| RAM-002 | attivo | Nessun limite al numero di rami né di agenti simultanei: niente conferma dal terzo agente, niente coda automatica di `corsia_avvia` per numero. | Avviare cinque agenti in cinque rami parte subito, senza dialoghi. |
| RAM-003 | attivo | La prima pill mostra il nome del ramo della copia principale con badge «copia principale», non «Principale». HEAD staccato è uno stato esplicito. | Copia principale su `develop`: la prima pill dice `develop`. |
| RAM-004 | attivo | Clic su una pill senza cartella: checkout nella copia principale se è sicuro (pulita, nessun agente, terminale o dev server, nessuna operazione git in corso, ramo non occupato altrove); altrimenti worktree automatico con avviso e azione «Porta nella copia principale». Le guardie si ricontrollano nel backend. | Copia principale sporca, clic su `feature/x`: si apre un worktree, i file sporchi restano su `main`. |
| RAM-005 | attivo | La barra mostra i rami vivi (copia principale, attivo, pin, con cartella, con agente o terminale, modificati, in conflitto, recenti ≤14 giorni, tuoi); gli altri sono dietro «+N» in un pannello completo ricercabile (locali, remoti di ogni remote, altre macchine). | Repo con 300 rami: la barra ne mostra 8, «+292» apre l'elenco con ricerca. |
| RAM-006 | attivo, precisato nella fase 0 approvata il 2026-12-21 («ok mi piace procedi») | Rinominare una pill rinomina il ramo git (`git branch -m`), metadati compresi, senza avviare anche l'apertura. | Doppio clic su `feature/x`, nome `feature/login`: `git branch` mostra `feature/login`. Nessun checkout o creazione di worktree durante la rinomina; clic singolo invariato nell'esito (RAM-004). |
| RAM-007 | attivo | Ogni ramo ha una base (override dell'utente → upstream diverso dal ramo → default del remote → main/master/trunk/develop → ramo della copia principale), modificabile; il diff del ramo è three-dot sul merge-base. | `feature/x` nato da `develop`: la base mostrata è `develop` dopo l'override, non `main`. |
| RAM-008 | attivo | Il file tree ha la modalità «modifiche del ramo rispetto alla base» (commit del ramo + non committato + non tracciati), con i file eliminati visibili e un'intestazione base/avanti/indietro/file/righe. | `feature/x` con 3 commit e 1 file sporco: il tree marca i 4 file, anche quello cancellato. |
| RAM-009 | attivo | La colonna Git è centrata sul ramo attivo e propone una sola azione primaria contestuale (Risolvi conflitti → Commit → Pubblica ramo → Pull/Push/Sincronizza → Crea PR → Merge) con le secondarie a portata; ogni azione disabilitata dice perché. | Ramo pubblicato, pulito, 2 commit avanti: azione primaria «Push». |
| RAM-010 | attivo | Commit semplice: un campo messaggio proposto dall'AI e modificabile, tutti i file per default con possibilità di escluderne, «Commit» e «Commit e push». Hook e firma configurati dall'utente vengono rispettati; il loro errore si mostra. | Due file modificati, «Commit e push»: un commit con entrambi, poi push. |
| RAM-011 | attivo | Pull: fast-forward automatico; se locale e remoto divergono Studio chiede «Rebase» o «Merge», mai in silenzio. Conflitti: stato con «Continua»/«Annulla», mai lasciati a metà senza segnalarli. | Locale 1 avanti e 2 indietro: Pull mostra la scelta Rebase/Merge. |
| RAM-012 | attivo | «Pubblica ramo» per un ramo senza upstream (`push -u` sul remote scelto); push sempre con refspec esplicita; force solo esplicito e con lease. Upstream sparito mostrato come tale. | Ramo nuovo: azione primaria «Pubblica ramo»; dopo, «Crea PR». |
| RAM-013 | attivo | PR su GitHub (gh o token): crea (titolo e descrizione proposti dall'AI, bozza opzionale), stato con check e review, merge (merge/squash/rebase). Per GitLab, Bitbucket, Azure DevOps, Gitea e self-hosted Studio apre la pagina di nuova PR nel browser. | Ramo pubblicato su GitHub: «Crea PR» apre la PR e la colonna mostra i check. |
| RAM-014 | attivo | Merge locale del ramo nella sua base/target (fast-forward, merge commit o squash), anche con la base non in checkout; conflitti risolti nel ramo, mai sulla base. Repo senza remote: merge locale sì, publish e PR no. | Repo locale, `feature/x` pulito: «Merge in main» sposta `main` senza checkout. |
| RAM-015 | attivo | Dopo un merge (locale o PR) Studio chiede subito se eliminare il ramo (locale e, a scelta, remoto); il ramo della copia principale e il default non sono mai eliminabili. | PR unita: dialog «Eliminare feature/x? ☐ anche su origin». |
| RAM-016 | attivo | Robustezza: nessuna variabile `GIT_DIR`/`GIT_WORK_TREE` ereditata, nessun prompt su terminale, timeout su comandi con hook e di rete, nessuna mutazione con rebase/merge/cherry-pick/revert in corso, repo in sottocartella, rami con `/` e unicode, upstream sparito. | Studio lanciato da un hook con `GIT_DIR` impostato: le azioni agiscono sul progetto aperto. |
| RAM-017 | attivo | Multi-istanza: un ramo presente su più macchine è una pill con il glifo di ciascuna; un ramo solo su un'altra macchina non si crea in silenzio («Apri qui» esplicito); le azioni su cartelle e rami girano sulla macchina che li possiede. | Ramo `fix/a` solo sul Mac: dal PC la pill ha il glifo Mac e «Apri qui». |
| RAM-018 | attivo | Gli strumenti agente `corsia_*` parlano di rami: `corsia_avvia` accetta un ramo esistente; l'agente lavora in una cartella isolata quando la copia principale è occupata. | «Lavora su feature/x»: `corsia_avvia` con `ramo: feature/x` apre la pill del ramo e avvia l'agente lì. |

2026-12-14, RAM-015/016 — Utente: «un ramo "lane-wt-2" che non riesco a chiudere». Se Git vede ancora un worktree creato da Studio ma la corsia non è aperta, l'eliminazione del ramo deve liberare il checkout pulito senza toccare cartelle esterne o perdere file locali, inclusi quelli ignorati.

### Semplificazione del 2026-12-14

Utente: «modifiche del ramo l'avrei visto nella colonna Git», «altri progetti anche con origin non su github hanno branch o worktree e non riesco a chiuderli nè aprirli», «l'agente deve poter aprire rami, chiuderli, fare lavori in parallelo […] includere quel lavoro e chiuderli».

| ID | Stato | Requisito | Scenario concreto |
|---|---|---|---|
| RAM-019 | attivo, sostituisce la presentazione di RAM-001/003/008/017 | I dettagli della cartella e della macchina non ingombrano la barra. Il confronto vive in Git, non nel navigatore dei file. | Su `main` ordinario si legge il nome, senza confronto con sé stesso. Su `feature` si esaminano i file rispetto alla base in Git. |
| RAM-020 | attivo, precisa RAM-004/005/015/018 | Aprire, chiudere e riaprire non richiede GitHub e non significa eliminare. Gli agenti possono lavorare in parallelo, integrare e chiudere. | Due rami in cartelle distinte con origin non GitHub: riaprire un lavoro senza perdere file e integrare quello pronto senza interferire con l'altro. |
| RAM-021 | attivo, precisa RAM-003/018 | Utente, 2026-12-14: «quel ramo viene visto ma l'agente ci sta lavorando dalla interfaccia che dice ancora main». La sessione appartiene alla cartella, non al nome del ramo. | `git branch feature` non crea un agente. Con `git switch feature` nella stessa cartella, selezione, stato dell'agente e modifiche passano a `feature` senza cambiare chat. Una delega in worktree ha un agente indipendente. |

**RAM-022 · attivo · 2026-12-15.** Utente: «non avevo poi modo di tornare al main se non con la combinazione ctrl+alt+->». Con un Lab aperto dall'agente, anche senza dati Git o durante il caricamento, la prima scheda permette di tornare alla chat della copia principale con un clic, senza checkout. Quando arriva HEAD la scheda mostra il ramo effettivo o HEAD staccato, una sola volta.

### Git e storico delle sessioni — 2026-12-20

Fonte: sessione 01a292af, «Sì, sono d'accordo con te su C» e «un prototipo in HTML». Direzione approvata per la simulazione in main, non implementazione o verifica nell'app.

| ID | Stato | Requisito | Scenario |
|---|---|---|---|
| RAM-023 | attivo | Nella colonna unificata, stato e sincronizzazione sopra lo storico per lavoro. Ricerca comune e viste Sessioni e Commit. | Una sessione tratta due lavori; un lavoro attraversa più conversazioni. Ritrovare entrambi dal commit condiviso e aprire la sessione scelta. Senza repository resta lo storico delle conversazioni. |
| RAM-024 | attivo | Tenere visibili push, pull e cambi di ramo durante il lavoro, senza attribuire un checkout di origine ignota. | Mentre si lavora su main compare una ricerca parallela. Distinguerla dal cambio di ramo nella stessa cartella (RAM-021). |
| RAM-025 | attivo | Seguire GitHub Actions per progetto e workflow; per Studio notificare sia successo sia errore. | L’installer locale è disponibile ma Windows fallisce nel cloud: distinguere i due esiti e risalire al job e al commit. |
| RAM-026 | attivo | Nella GUI vuota proporre la ripresa dell’ultima sessione incompleta prima dei task (RSE-001…007). | Riprendere con un clic dopo un’interruzione senza rieseguire la richiesta. Nessun suggerimento a lavoro concluso. |

**RAM-027 · attivo · 2026-12-20.** Utente: «Ok, si, ci sta, mi piace» sulla colonna completa di `proto/git-storico.html` (sessione 01a292af). Approvata la navigazione File / Git e storico / Coda. Scenario: aprire la coda in un clic, ritrovare le sessioni nello storico, accedere a Regole e skill e a Progetto (Diario e documenti) dal menu `…`. Una proposta di regola in attesa è segnalata sul menu anche quando è chiuso. Approvazione del prototipo, non verifica nell’app.

**RAM-028 · attivo · 2026-12-28.** Utente: «i comandi push, pull o altri che lancio manualmente dalla colonna git e storico sembrano non continuare se mi sposto su un altro progetto […] serve in generale aggiungere più feedback, microinterazioni e animazioni». Comando, esito e bozza del commit appartengono alla cartella, non alla colonna montata. Scenario: push su A, passaggio a B, ritorno su A: il push è ancora in corso e non si può rilanciare; se è finito, si vede l'esito.

**Implementazione autorizzata, 2026-12-20 (RAM-023…027):** «Si procedi pure e usa subagenti per lo sviluppo». Per RAM-025, la scelta D registrata in `docs/progetto/decisioni.md` comprende avvisi facoltativi su Companion e Remote. La scelta C iniziale riguarda solo OMP Studio. Per RAM-023 l’agente riusa il titolo esplicito `[lavoro …]` nel diario per continuare un obiettivo incompiuto; assegna un titolo distinto alla correzione di un lavoro concluso. Le sole date non dimostrano un legame.

### Rami in parallelo — 2026-12-29

Fonte: sessione 01a2c319, Studio Design «Rami in parallelo», V3 approvata («approvato direi. procedi pure»). Richiesta: «L'obiettivo sarebbe avere la gestione più trasparente, liscia e veloce che ci sia, con feedback, interazioni, comunicazioni chiare e sistemi di correzione degli errori in automatico». Specifica S-01…S-31 nel design. Approvazione del design, non verifica nell'app.

| ID | Stato | Requisito | Scenario |
|---|---|---|---|
| RAM-029 | attivo, implementato; prova reale da fare | Il + apre subito la chat vuota normale di un nuovo ramo. Ramo e cartella nascono all'invio del primo messaggio. «Parte da main» nel composer offre base, ramo esistente e prototipo. «deve essere una chat normale con lo stesso stato idle vuoto della chat main». | Premere + due volte: una sola scheda. Chiuderla senza scrivere: nessun ramo e nessuna cartella. |
| RAM-030 | attivo, implementato; prova reale da fare | Il nome del ramo lo scrive un modello veloce dal primo messaggio, senza far aspettare l'agente. Se non risponde valgono le parole del messaggio; un nome scelto dall'utente vince. | «Correggi il pulsante Invia su iPad»: l'agente parte, poi il ramo prende un nome breve. |
| RAM-031 | attivo, implementato; prova reale da fare; sostituisce la presentazione di RAM-005/019 | Nella barra solo il nome e al massimo un segno: anello che gira, anello fermo, punto ambra, spunta. Stato e azioni nel popover, con pulsanti a tutta larghezza uno per riga. «mi dà l'idea che diventa affollato, confusionario». File da salvare e commit da inviare si leggono nel popover e nella colonna Git. | Sette rami che fanno cose diverse: nessuna scritta di stato nella barra. |
| RAM-032 | attivo, precisato da RAM-042; prova reale da fare | Tre forme: ciò che chiede una decisione è un blocco grande in chat; ciò che sta succedendo è una pillola degli avvisi con al massimo «Annulla»; ciò che è successo è una riga in chat. | Lavoro finito: «Vuoi unirlo in main?». L'attesa nella chat del ramo segue RAM-042. |
| RAM-042 | attivo, 2026-12-30 | Utente: «bloccare il pulsante e mostrare lo stato invece di fare affidamento ai toast se sono nella chat del ramo che deve essere unito». | Studio in italiano, anche con l'altro computer in inglese: premere Unisci con main occupata. Il blocco mostra l'attesa in italiano, impedisce il secondo clic e segue l'unione. |
| RAM-033 | attivo, implementato; prova reale da fare | L'unione la fa Studio, una alla volta, appena main finisce e prima del prossimo task in coda, anche a finestra nascosta. Scrivere ancora al ramo annulla la richiesta. | main lavora con un task in coda: finisce, il ramo si unisce, poi parte il task. |
| RAM-034 | attivo, implementato; prova reale da fare | Se main ha una domanda aperta, anche dedotta a fine turno, l'unione aspetta. «Unisci adesso» è disponibile se i file sono diversi. Con modifiche non salvate sugli stessi file aspetta sempre. | main chiude il turno chiedendo una scelta: nessuna unione automatica finché non si risponde. |
| RAM-035 | attivo, implementato; prova reale da fare; modifica il Gate R43 sui conflitti | L'agente del ramo risolve il conflitto solo nel ramo e rilancia i test. Poi serve l'utente: azione principale «Parlane con main», secondaria «Unisci così». | Stesse righe cambiate: main non cambia finché l'utente non ha deciso. |
| RAM-036 | attivo, implementato; prova reale da fare; sostituisce RAM-015 dopo l'unione | Unito il ramo, Studio toglie cartella e ramo senza domande. «Annulla» ripristina main, ramo e cartella; se main è andato avanti propone un commit che toglie solo quelle modifiche. | Unire e annullare: il ramo torna con i suoi commit. |
| RAM-037 | attivo, implementato; prova reale da fare; sostituisce il blocco di RAM-016 nelle chiusure dopo l'unione | I file locali rimasti nella cartella si conservano 30 giorni, recuperabili, e non bloccano la chiusura. | `.env` modificato nel ramo: il ramo si chiude e il file si ritrova. |
| RAM-038 | attivo, implementato; prova reale da fare | «Chiusi di recente» in Tutti i rami, con «Ripristina» per 30 giorni. | Ramo eliminato ieri senza unirlo: Ripristina lo riporta. |
| RAM-039 | attivo, implementato; prova reale da fare; precisa RAM-017 | Un ramo unito ed eliminato su un computer si elimina sull'altro solo se lì non c'è lavoro in più; se è spento, quando torna in linea. La copia su GitHub si elimina solo se identica a quella unita. | PC spento durante l'unione sul Mac: alla riaccensione il ramo si chiude; con 2 commit in più resta. |
| RAM-040 | attivo, implementato il 2026-12-30; prova reale da fare | I task sono del progetto, mai di un ramo: «non voglio che i task siano divisi per ramo, li voglio sempre globali del progetto». Vale anche per i task salvati dall'agente (`project_tasks`) e per `/tasks`. | Da una chat su un ramo chiedere «salva un task»: compare subito nella coda del progetto e resta dopo la chiusura del ramo. |

### Avvio di un task dal ramo aperto — 2026-12-30

Utente: «se apro un nuovo ramo vuoto o faccio una nuova chat su un ramo […] se premo "avvia" su un task mi aspetto che parta su questo ramo, non che visto che è salvato come avvio su main mi parte su main o su un terzo ramo […] se sono su un ramo che sta già lavorando e faccio partire un task mi aspetto sempre che ne crei uno nuovo».

| ID | Stato | Requisito | Scenario |
|---|---|---|---|
| RAM-040 | attivo, implementato; prova reale da fare; precisa CMP-020/022 | «Avvia» in un ramo aperto parte in quel ramo, anche se il task ne ha salvato un altro. Se il ramo sta lavorando ne nasce uno nuovo. Il ramo salvato vale dalla copia principale, nell'editor del task e per gli avvii automatici, programmati o dal telefono. | Task salvato su main: dal + e da un ramo fermo parte lì; da un ramo al lavoro, o da main al lavoro, parte in un ramo nuovo. |

| Oggi | Esito | Destinazione |
|---|---|---|
| Finestra «Nuovo ramo» con casella worktree | rimossa, confermata il 2026-12-29 con domanda dedicata | RAM-029 |
| Avviso flottante sopra la barra | rimosso, confermato il 2026-12-29 con domanda dedicata | RAM-032 |
| Domanda «Eliminare il ramo?» dopo l'unione | rimossa, confermata il 2026-12-29 con domanda dedicata | RAM-036 |
| Menu del + (nuovo ramo, ramo con agente, prototipo, tutti i rami) | spostato | RAM-029; «Tutti i rami» resta su «+N» |
| Asterisco e ↑↓ nella barra | spostati | RAM-031 |
| «Porta nella copia principale» | mantenuto | Menu contestuale del ramo |
| Dialogo per eliminare a mano un ramo non unito | mantenuto | Invariato, con recupero da RAM-038 |

**Verifiche del 2026-12-29** (sviluppo, prima della prova nell'app installata)

| ID | Scenario eseguito | Risultato | Prova |
|---|---|---|---|
| RAM-029 | + due volte, × senza scrivere, doppio invio, cartella che non nasce | superato con Git e chat simulati | `test/branch-unions.test.ts`, «scheda nuovo ramo» |
| RAM-030 | Nome dal modello, ripiego sulle parole, nome già preso | superato con modello simulato | `test/branch-unions.test.ts` |
| RAM-031, RAM-032 | Barra con sei rami, popover col mouse e da tastiera, menu, blocchi, pillola e riga | visto nel browser con dati finti | sessione del 2026-12-29 |
| RAM-033, RAM-034 | main al lavoro con coda, domanda a fine turno, stessi file non salvati, due rami insieme, ramo che riprende a lavorare | superato con Git e chat simulati | `test/branch-unions.test.ts`, «il giro completo» |
| RAM-035 | Conflitto, test che non passa, confronto con main, decisione, unione | superato con Git e chat simulati | `test/branch-unions.test.ts` |
| RAM-036, RAM-037, RAM-038 | Unire, chiudere, annullare subito o con main avanti, riunire dopo l'annullamento, ripristinare un ramo mai unito, file locali | superato su repository Git veri e temporanei | test Rust `chiusura_*`, `annulla_*`, `ripristino_*` in `worktrees.rs` |
| RAM-039 | Copia remota eliminata solo se identica e ripubblicata | superato su un remoto Git locale | test Rust `copia_remota_*` |
| RAM-039 | Due computer veri, uno spento durante l'unione; GitHub vero | **non eseguito** | serve la stessa Nightly su Mac e PC |

Limiti noti: il + su un progetto che vive sull'altro computer crea subito ramo e cartella là, senza la scheda vuota. La domanda «Eliminare il ramo?» resta per le unioni fatte dalla colonna Git e per le PR. Dal 2026-12-30, se una cartella creata fuori da Studio contiene file ignorati, la domanda li elenca e chiede conferma: prima falliva a ogni tentativo (prova: `test/branch-unions.test.ts`; dialogo non provato nell'app).

**RAM-041 · attivo · 2026-12-30** (già RAM-029 nel ramo `tasks`, da distinguere dalla chat vuota). Utente: «voglio che click destro faccia come click destro sul badge del ramo aperto». In «Tutti i rami», clic destro su un ramo anche nascosto: compaiono le azioni del suo badge, senza checkout e senza menu del browser. Restano le protezioni della copia principale e del ramo predefinito.

## Rimozioni confermate

Utente, 2026-12-13, domanda dedicata via `ask` (punto 8), tutte confermate:

| Cosa | Esito | Destinazione |
|---|---|---|
| Conferma «dal terzo agente» e coda di `corsia_avvia` oltre 2 agenti (`CONCURRENCY_SOFT_CAP`) | rimossa | RAM-002 |
| Etichetta fissa «Principale» | sostituita | RAM-003 |
| Menu «+ → Apri branch» | sostituito | pannello completo, RAM-005 |
| Vista Git del popover progetto (checkout + pull-ff della sola Principale, TPR-018…022) | ridotta a riepilogo con rimando alla colonna Git | RAM-009 |
| Archiviazione automatica dopo l'integrazione dei rami adottati | sostituita | RAM-015 |

## Verifiche

| Data | Requisiti | Scenario | Esito | Prova |
|---|---|---|---|
| 2026-12-31 | RAM-029, R-MI-94 | Utente: «premo sul più […] ma se lo clicco non succede niente». Con l'agente di main al lavoro la scheda «Nuovo ramo» valeva come main, e la protezione «una sola esecuzione per ramo» riportava subito su main | corretta e superata con Git e chat simulati; app installata da provare | `test/branch-unions.test.ts`, «con main al lavoro la scheda resta aperta»; log di Studio delle 17:05 |
| 2026-12-30 | RAM-042 | Risposta in inglese con Studio in italiano; attesa di main, file, domanda, unione, chiusura | Pulsante bloccato dal clic, stato in italiano senza toast nella chat del ramo, toast italiano fuori dalla chat | WebKit su Vite, `BranchChatBlocks` con risposte e riepiloghi remoti simulati. Da provare fra due computer. |
| 2026-12-30 | RAM-041 | Clic destro su main nella barra e nell’elenco, remoto seguito e non seguito, Esc e rinomina di un ramo nascosto | Menu equivalenti su main con eliminazione disabilitata; Esc lascia aperto l’elenco, la rinomina porta il focus sul nome corretto | WebKit su Vite, `LaneStrip` e `BranchPanel` con dati Git simulati; nessuna modifica su disco. |
| 2026-12-29 | RAM-005, RAM-017 | Ramo che esiste solo sull'altro computer e lì non è aperto: presente nell'elenco completo, assente dalla barra. Scelta dell'utente del 2026-12-29: farli comparire | superata nella logica; non provata fra i due computer | `test/branch-pills.test.ts` |
| 2026-12-29 | RAM-005, RAM-017 | Ramo chiuso o archiviato sul Mac: nella barra del PC resta solo il ramo ancora aperto | superata nella logica; non provata fra i due computer | `test/branch-pills.test.ts` |
| 2026-12-29 | RAM-005 | Ramo eliminato sul Mac mentre cade il collegamento con il PC: alla riconnessione l'elenco sul PC non lo mostra più | superata con IPC simulato; non provata fra i due computer | `test/branch-link-recovery.test.ts` |
| 2026-12-28 | RAM-028 | Push su un progetto, passaggio a un altro e ritorno: pulsanti fermi e «Push in corso», poi esito; push concluso altrove; pull fallito con dettaglio | superata nel browser con IPC simulato; non eseguito un push reale | App su Vite, `gitWork.svelte.ts`, `GitActivity.svelte`. |
| 2026-12-25 | RAM-015, RAM-016 | Un file locale copiato nella corsia e poi modificato: la rimozione lo elenca e si ferma, con la conferma procede; anche il rifiuto dalla revisione chiede conferma | superata nel backend su repository temporaneo; dialogo di revisione non provato nell'app | `cargo test --lib`, `copia_allowlist_modificata_chiede_conferma_prima_della_rimozione` |
| 2026-12-20 | RAM-023, RAM-027 | Due lavori con commit comune, un lavoro su due sessioni, riapertura dello stesso commit, passaggio a un progetto senza Git, accesso a Coda, Regole e Progetto | superata in Chrome con IPC simulato; ripresa tra macchine non provata | Pagina Studio su Vite, 260 px, `test/work-history.test.ts`, `test/studio-docs.test.ts`; `recent_commits_limita_e_ordina` su un repository temporaneo reale per l’hash abbreviato. |
| 2026-12-20 | RAM-024 | Stato Pull e Push e distinzione tra cambio di HEAD e rami paralleli | verificata la logica, non eseguito un push o pull su origin | `test/git-surface.test.ts`, `test/branch-pills.test.ts`; comandi visibili nello smoke Chrome. |
| 2026-12-20 | RAM-025 | Nightly cloud fallita, job Windows, chiusura dell’avviso in Companion, due esiti simultanei su Remote | superata con dati simulati e relay locale; da provare con workflow, notifica nativa e telefono reali | Chrome su Vite con IPC simulato, `github::actions::tests`, `test/github-actions.test.ts`, `relay/test/push.test.ts` (gruppo trigger). |
| 2026-12-20 | RAM-026 | Chat vuota, richiesta senza risposta: clic su Riprendi senza invio di prompt. Nessun avviso dopo risposta conclusa | superata con IPC simulato; non simulato un crash nativo | Chrome su Vite, `test/interrupted-session.test.ts`, `test/session-open-items.test.ts`. Restano valide le prove desktop aperte del registro RSE. |
| 2026-12-15 | RAM-022 | Lab attivo senza dati Git nella barra: prima scheda presente e clic sulla Principale; arrivo di HEAD senza duplicazioni | superata in WebKit con IPC simulato | Fixture Svelte `LaneStrip` con `LaneStrip.svelte` e store reali; `npm test -- --file branch-pills.test.ts`; prova desktop da ripetere in app. |
| 2026-12-21 | RAM-004, RAM-006 | Doppio clic su `feature`: compare il campo di rinomina e dopo 550 ms nessuna chiamata IPC. Esc, clic singolo e Invio verificati separatamente. | Superata la distinzione del gesto in Chromium con IPC simulato; non provata la rinomina Git su disco. | Sessione 01a2983d, Vite, fixture S80 e registro delle chiamate `git_branch_switch`. |
| 2026-12-14 | RAM-019…021 | `main`, apertura di `feature/login`, diff di `login.ts`, chiusura e riapertura dalla chat, due conferme «Mantieni», checkout di `fix/export` nella stessa cartella | superata in WebKit con IPC simulato, non desktop | Prova sui componenti Svelte con Vite: barra e colonna Git mostrano `fix/export`, confronto aggiornato, chat principale e delega distinte. `npm test` mirato: 256/256. |
| 2026-12-14 | RAM-020, RAM-021 | Creazione di un ramo, checkout esterno da sottocartella e due worktree integrati su origin non GitHub | superata su repository temporanei reali; non provati due computer fisici o due modelli live | `checkout_esterno_sposta_head_ma_non_il_worktree_delegato`, `integra_e_chiude_due_lavori_paralleli_con_origin_non_github`, `push_non_elimina_rami_remoti_accodati_da_versioni_precedenti` |
| 2026-12-14 | RAM-015, RAM-016 | Eliminazione senza corsia da sottocartella: rifiuto con file non tracciato o ignorato, rimozione di ramo e worktree una volta pulito | superata nel backend, non provata dalla UI | `cargo test --lib` mirato, 8/8, incluso `eliminazione_ramo_senza_corsia_preserva_file_locali_e_libera_il_checkout_pulito` |
| 2026-12-13 | RAM-004, RAM-006, RAM-007, RAM-008 (backend), RAM-010…016 | Repository temporanei: overview con remote/default/upstream sparito/worktree, precedenza della base, switch rifiutato con copia sporca o ramo occupato, rename con metadati, delete protetto/non integrato/con lease, diff three-dot con non committati, rinomine ed eliminati, commit con esclusioni dalla radice e hook che fallisce, pull ff/divergente/conflitto con autostash, push con `-u` e rifiuto non fast-forward, merge sui ref ff/squash/conflitto con target intatto, continua/annulla anche per squash, PR (parsing URL, compare URL, mappatura gh), `GIT_DIR` ereditato rimosso | superata (test automatici) | `cargo test --lib` 1006/1006 (`git_branches` 31, `pulls` 16, `git_ai` 9, `git_env`) |
| 2026-12-13 | RAM-002, RAM-003, RAM-005, RAM-009, RAM-017, RAM-018 (logica) | Regole dell'insieme vivo e «+N», etichetta della prima pill, HEAD staccato, rami solo su un'altra macchina, macchina a stati dell'azione primaria (29 casi), `corsia_avvia` con ramo esistente, nessuna coda oltre due agenti | superata (test automatici) | `npm test` 2372/2372, `npm run check` 0 errori |
| — | tutti | Percorso reale nell'app desktop (clic sulle pill, commit, push, PR, merge, file tree a base, Windows) | da eseguire | La build desktop non si avvia da agente (AGENTS.md §5); `process_has_live_children` per Windows non compilato su questa macchina |

2026-12-24, correzioni prima della 1.12.0 (utente: «correggi pure tutto, non solo i più gravi, ma anche tutti gli altri problemi che hanno trovato») — RAM-015/016: i file ignorati che andrebbero persi si elencano e si eliminano solo con conferma. Non contano le cartelle rigenerabili, quelle con un proprio `.gitignore` a `*` e i file identici a quelli della copia principale. Le chiusure automatiche non li scartano mai: la corsia integrata resta in barra con il motivo. RAM-014: un rebase o un merge in corso blocca solo se riguarda il ramo di destinazione. Prova: `cargo test --lib -- worktrees git_branches lane_integrate`, 98 superati; dialoghi non provati nell'app.

**RAM-043 · attivo · 2026-12-30.** Utente: «Correggi "Elimina ramo": fallisce con "Git non ha eliminato il ramo" quando il ramo è registrato in un worktree la cui cartella non esiste più». Registrazione orfana (prunable, non bloccata, cartella assente): Studio toglie solo quella e poi il ramo, anche se la cartella non l'aveva creata lui. Bloccata: rifiutata. Se l'eliminazione fallisce senza aver tolto cartelle, nessun archivio residuo; l'errore porta il messaggio di Git.

**RAM-044 · attivo · 2027-01-02.** Segnalazione dell'utente: «La scheda di corsia_proponi non compare e l'agente resta in attesa per sempre», con la richiesta «Mai un'attesa muta». Una richiesta che aspetta un clic (`corsia_proponi`, `corsia_revisione`) si vede in ogni caso: nella sua scheda in chat oppure, se la trascrizione non ne ha una, in un riquadro sopra la conversazione. Se la chiamata viene annullata, la sessione si chiude o passano 30 minuti, la richiesta sparisce e l'agente riceve un esito esplicito; il silenzio non vale come consenso. Scenario: l'agente chiama `corsia_proponi` fuori dal tool diretto, il lavoro passa in background e la domanda resta visibile e cliccabile.

Cause trovate con omp 19.9.2: la scheda nasce dal nome del tool, ma da bash la trascrizione contiene solo `bash` e la richiesta ha l'id `<chiamata>:cmd:0`; senza `loadMode: essential` omp offriva il tool al modello solo come comando di bash; Bun chiudeva la `fetch` ferma dopo 5 minuti; il bridge non si accorgeva di una chiamata annullata.

| Data | Requisiti | Scenario | Esito | Prova |
|---|---|---|---|---|
| 2027-01-02 | RAM-044 | omp 19.9.2 reale con modello e bridge simulati: chiamata diretta, da bash, da bash in background, da eval, annullata | Prima: da bash nessun evento `corsia_proponi`. Dopo: tool diretto offerto al modello, da bash rifiuto immediato (`command not found`), da eval la richiesta arriva al bridge, annullamento con esito esplicito | script temporaneo, sessione del 2027-01-02 |
| 2027-01-02 | RAM-044 | Richiesta senza scheda, con scheda, scheda smontata, annullata, risposta non consegnata | superata | `test/richieste-agente.test.ts`; test Rust `la_chiamata_annullata_chiude_subito_l_attesa` e vicini |
| 2027-01-02 | RAM-044, R-LAB-09 | Riquadro con proposta e revisione del brief, nessun doppione con la scheda in chat | superata in WebKit con dati simulati | pagina temporanea su Vite, rimossa |
| 2027-01-02 | RAM-044 | Clic nell'app installata con un agente vero | **non eseguito** | serve una Nightly |
