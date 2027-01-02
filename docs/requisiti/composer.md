# Composer GUI — registro dei requisiti

Discussione del 2026-12-16. I requisiti attivi indicano l'indirizzo approvato, non l'implementazione. Nessuna verifica del nuovo flusso eseguita. S01–S08 e le schede collegate restano fonti di proposte, non specifiche approvate in blocco.

## Fonti — utente, 2026-12-16

- F1: «il 95% dei messaggi sarà testo normale come questo […] l’interfaccia in più non deve finire a rompere le scatole»; «deve esserci nel momento in cui facciamo quel “di più”».
- F2: «nei composer della gui no, stai scrivendo su questo progetto e qua rimane». Scelta tra progetti riservata al Companion.
- F3: «scrivo sempre nello stesso composer ma mentre scrivo posso scegliere se salvarlo come task e nella gui mi compaiono tutte le opzioni del task, così da togliere la schermata apposta e avere un solo punto d’ingresso».
- F4: «l’anteprima di quello che parte va benissimo nel salvataggio dei task o come info prima di mandare un messaggio diretto in chat».
- F5: «per allegati evoluti sono d’accordo con tutto», in riferimento alla proposta B della stessa discussione.
- F6: «la scrittura intelligente possiamo anche valutare più possibilità […] tipo jev»; riferimento: https://shapeshiftui.vercel.app/. Non autorizza l'invio di bozze a servizi esterni.
- F7: «possiamo sempre metterlo facoltativo come configurazione per l'utente».
- F8: «invertirei le due colonne editor e chat, per mettere centrale la GUI così anche i collegamenti tra task, sessioni e chat sono più vicini mentalmente».
- F9: «si salvi in automatico tipo bozza di task se era una chat vuota ed era un primo messaggio», mentre la risposta «diventa una bolla fluttuante e blurra la chat sottostante che ritorna quando chiudo il task che avevo aperto e salvo».
- F10: «sì ci sta le bozza siano una sezione della coda task», conferma della proposta A per i primi messaggi sospesi.
- F11: «Sì, mi torna tutto», conferma della proposta di lasciare il primo messaggio in Bozze e il campo libero alla chiusura del task, ripristinare automaticamente la risposta dalla bolla e conservare le bozze oltre il riavvio senza scadenza.

- F12: «non voglio che il composer si modifichi come shapeshift […] riconoscere in tempo reale la scrittura e fornire strumenti apposta». «la prima immagine» o l'immagine incollata «diventa un badge in quella posizione del testo» con popover «sostituisci, censura ecc»; «per i riconoscimenti dubbi va bene una sottolineatura di suggerimento».
- F13: «da composer vuoto […] “salva come task” e allora il composer e la chat si aggiornano» per preparare un nuovo task; «“programma l'invio al reset” […] modifica il composer per far comparire sopra la gestione di schedulazione».

- F14: «Esatto proprio quelloooo […] quando faccio dettato […] mi riconosce più cose possibili, anche tipo dire di fare il lavoro su un altro branch e crea il git tutto tutto». Confermata la proposta C: comandi multipli iniziali e contenuto nello stesso dettato, con recupero del testo originale.

- F15: «rendere un prompt più strutturato e con i riferimenti già impostati per partire subito col lavoro con l’agente principale». Per la creazione del ramo: «quando parte il lavoro quindi B».
- F16: «non vorrei […] un rallentamento […] per quel 90% delle volte che sto rispondendo brevemente a una chat o sto facendo una richiesta semplice che voglio vada diretta». Tenere pronto un modello rapido tramite omp è un’ipotesi da valutare, non una scelta tecnica.

- F17: «se scrivo un messaggio un po' lungo o i primi riconoscimenti trovano possibili comandi facciamo partire il controllo intelligente»; «il messaggio è breve e il riconoscimento non trova nulla quindi lo manda subito».
- F18: «teniamo il messaggio lì con nel composer indicando chiaramente che sta facendo classificazione», pulsante «premi nuovamente invio per mandare così»; «se premo di nuovo invio manda il messaggio grezzo», altrimenti «manderà il messaggio strutturato quando ha finito».

- F19: «lo farà omp come agente invece che studio in automatico […] ed è così per la maggior parte delle richieste». Esempio: chiedere di salvare un nuovo task in coda, non di eseguire il lavoro descritto.

- F20: «sì C assolutamente», conferma della proposta ibrida R5: miniatura e nome all’incolla, parole originali nelle citazioni, richiamo per nome e più riferimenti allo stesso allegato.

- F21: «sì perfetto mi torna tutto ottimo ragionamento», conferma della proposta R5.1 su identità, riordino, modifica, spostamento, eliminazione, annullamento e badge in attesa di immagini.

- F22: «vorrei evitare duplicazione di informazioni e creare rumore visivo […] se c'è un solo file basta il badge nel testo […] C dai ma appunto che non sia rumoroso visivamente». Variante discreta della raccolta espandibile R5.3.

- F23: «sì secondo me ci sta la distinzione, anche perché ora capita quando magari ho 10 file aperti nell'editor me li include sempre nel messaggio ma non volevo». Confermata R5.4: riferimento dinamico predefinito e istantanea facoltativa.

- F24: «almeno il riferimento di quello selezionato deve esserci, ma proprio solo tipo "riferimento selezionato da riga X a Y di file.txt" sempre ovviamente mostrato come tag nel messaggio in gui, non voglio il testo completo».

- F25: «se è solo tipo ABC che sono due parole, me lo metti con una grafica apposta ma in linea», per più righe «un testo scritto tipo un po' più piccolino, come quote», «al massimo due righe […] si può espandere con un click, però se no di default è compatta». Le venti parole sono un esempio, non una soglia fissa.

- F26: «se la risposta arriva da hermes e non da me, deve poterlo fare in qualche modo, quindi forse con il chiocciola a tutti i riferimenti». Approvata la palette unificata; sintassi MCP da concordare.

- F27: «va messa anche nelle risposte»; «devo poter citare un pezzo adesso non posso selezionare il testo»; «cliccabile che mi apre file nell’editor o che posso aprire l’anteprima e quindi mi apre la pagina dell’anteprima». Priorità a file e anteprime nelle risposte di omp e Hermes.

- F28: «Sì, mi torna tutto. Direi che possiamo chiudere R5 e passare a R6.» Approvati R5.10 e R5.11: collegamenti nelle risposte e selezione durante lo streaming. Chiusa la raccolta R5, non l’implementazione né la verifica. R6 parte da CMP-005/006.

- F29: «si gestisce la maniglia che divide editor e chat […] se voglio, mi allargo quella […] nella colonna dell’editore e basta». R6.1: basta il divisore esistente, senza espansione dedicata.

- F30: «va bene b», approvazione della proposta B per R6.2: annotazione rapida e Studio Design nella stessa colonna editor, con strumenti contestuali e passaggio esplicito alla lavagna. Studio Design resta un progetto separato (S12).

- F31: «sì, mi torna questa logica», proposta R6.2: clic per segnare, doppio clic per commentare, riferimenti anche prima dei punti.
- F32: «Assolutamente sì entrambe le possibilità però la scorciatoia globale ci sta assolutamente», R6.3: cattura Studio, finestra o area e incolla nativo.
- F33: «si può escludere completamente il punto dell’Ocr» e «la censura intelligente non è una cosa che mi interessa».
- F34: «guardami sto PDF, guardami questo Excel […] se l’è sempre gestito l’agente e secondo me ha senso che continui ad essere così». Documenti interi, senza selettori dedicati.
- F35: «Che sia io a deciderlo» (proposta R7.2/3: livelli, slider e precedenze); «Sì, perfetto, lo immaginavo proprio così» (R7.4: modalità e valori iniziali).
- F36: «quando ho aperto un progetto per la prima volta» e «dalle impostazioni rapide del progetto […] col clic col tasto destro nella top bar»; «sicuramente è uno strumento di ispezione», approvazione R7.5.
- F37: «nel momento in cui lo attivi, scegli il modello […] un modello, fallback che vuole»; «Sì, sì, va bene» alla proposta R8.1…3: avviso unico, consumi, prestazioni e configurazione semplice o avanzata.

- F38, 2026-12-16: «il mio primo messaggio fosse comunque visibile in alto a destra […] tipo time machine», «Togliamo poi la scritta "Studio" e il logo sopra ogni messaggio e il modello lo lasciamo vicino alle statistiche».
- F39, 2026-12-16: «la domanda […] sostituisce il composer», «coda 0 non vorrei mai vederlo», «nell'icona preferisco le barre tipo ricezione cellulare», «manca anche il logo del provider vicino al modello». Proposta Conversazione III approvata come direzione, non come vincolo sulle dimensioni.
- F40, 2026-12-16: «tieni a mente anche il motion design, tutto bello animato fluido nulla a scatto». Adattare anche colonna stretta e dettati lunghi direttamente nell'app.

| ID | Fonte | Requisito attivo | Scenario da verificare |
| --- | --- | --- | --- |
| CMP-059 | F38 | Richiesta del turno ancorata quando fuori vista, tacche navigabili per messaggio, identità del modello nel riepilogo. | Attraversare una risposta con 150 operazioni, saltare al turno precedente e tornare alla domanda senza duplicazioni. |
| CMP-060 | F39 | Stato integrato solo se popolato; domanda sostitutiva. Ruolo, modello con logo, barre e slider compatto nei colori del tema. | Accodare e ritirare l'ultimo messaggio, aprire una domanda e cambiare livello con tastiera e trascinamento. |
| CMP-061 | F40 | Transizioni fluide e riducibili, controlli raggiungibili anche in poco spazio. | Ridimensionare mentre si compongono 500 parole con cinque foto; ripetere a movimento ridotto. |

## Requisiti e prove da eseguire — attivi salvo sostituzioni indicate

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-001 | F1 | Il testo normale resta il percorso principale, senza passaggi o pannelli aggiuntivi obbligatori. | Scrivere o dettare una discussione che menziona task e orari mentre arriva una risposta. Nessun cambio di modalità, spostamento del cursore o conferma in più per inviare in chat. |
| CMP-002 | F2 | Il composer GUI resta nel progetto corrente. Nessun invio ad altra chat di progetto né trasferimento della bozza ad altro progetto dal composer. Companion invariato. | In A citare B, cambiare progetto e tornare. La bozza resta di A; né la citazione né il cambio preparano un invio a B. |
| CMP-003 | F3 | Nello stesso campo si sceglie esplicitamente di preparare un task del progetto, con tutte le opzioni oggi disponibili. Obiettivo: un solo ingresso, senza schermata separata. | Da testo e due immagini passare a task, configurare modello e direttive, tornare indietro senza perdita né invio. Verificare anche la stabilità durante sincronizzazione (R-MI-92). |
| CMP-004 | F4 | Anteprima di quanto prepara Studio al salvataggio dei task e su richiesta prima dell'invio diretto. Dal 2026-12-27 CMP-082 sostituisce il passaggio obbligatorio al salvataggio: l'anteprima resta su richiesta. Distinguere le parti risolte solo all'avvio. | Con direttive e immagini confrontare anteprima e richiesta preparata. Chiudere l'anteprima non invia. Non attribuire a Studio le istruzioni interne del provider. |
| CMP-005 | F5, F33 | Sostituito il 2026-12-16 da CMP-047…049. La proposta iniziale comprendeva OCR e annotazioni. | La prova di correzione OCR non si applica; resta la verifica della copia oscurata. |
| CMP-006 | F5, F34 | Sostituito il 2026-12-16 da CMP-050 e CMP-034/035. La proposta iniziale comprendeva selettori di pagine, righe e colonne. | Al posto dell’estrazione parziale verificare documenti interi e selezione del codice nell’editor. |
| CMP-007 | F2, F5 | Citare messaggi, strumenti, task e progetti senza eseguire azioni sugli originali. | Citare due passaggi, un comando fallito e un task di B: ordine e rientri conservati, coda e progetto attivo invariati. |
| CMP-008 | F7 | Modello decisionale facoltativo e configurabile, non vincolato a Jev. | Senza provider decisionale scrivere, allegare e salvare un task senza inviare la bozza a un classificatore remoto. |
| CMP-009 | F8 | Disposizione di riferimento: barra laterale, chat GUI con composer, editor. Rispettare COL-001…008. | Dalla coda laterale aprire un task nella colonna centrale mantenendo visibile il codice a destra. |
| CMP-010 | F9 | Aprendo un altro task con un primo messaggio non inviato, conservarlo automaticamente come bozza non eseguibile del progetto. | In chat vuota scrivere con due foto, aprire e salvare un task esistente. Il primo messaggio è recuperabile con le foto; nessun avvio né invio implicito. |
| CMP-011 | F9 | In una conversazione avviata la risposta sospesa diventa una bolla fluttuante; la chat sottostante si sfoca. Al salvataggio e chiusura del task si torna alla conversazione e alla risposta. | Selezionare testo in una risposta con foto, aprire e salvare un task. Ritrovare chat, testo, selezione e foto senza invio. |
| CMP-012 | F9, F10 | La coda task del progetto ha una sezione Bozze, distinta dai lavori eseguibili. Riaprire e sospendere lo stesso primo messaggio aggiorna la stessa voce. Le risposte sospese restano nella conversazione. | Interrompere un primo messaggio, riprenderlo da Bozze, aggiungere una foto e interromperlo di nuovo. Compare una sola voce aggiornata, esclusa dall'avvio automatico. Una risposta in bolla non aggiunge voci. |
| CMP-013 | F11 | Alla chiusura del task il primo messaggio resta in Bozze e il composer torna vuoto. Una risposta sospesa torna invece automaticamente nel campo della sua conversazione. | Aprire e chiudere un task prima da una chat nuova, poi durante una risposta. Solo nel secondo caso il campo si ripopola; nessun invio. |
| CMP-014 | F11 | Le bozze del progetto conservano contenuto e allegati dopo il riavvio, senza scadenza automatica, fino all'uso o all'eliminazione esplicita. | Riavviare Studio e riaprire una bozza con due foto. Ritrovare testo e foto nello stesso ordine; la sola riapertura non consuma la bozza. |

## Scrittura intelligente — requisiti attivi, da verificare

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-015 | F1, F12 | Riconoscimento in tempo reale nel testo, non trasformazione generale della chat. Un'immagine incollata al cursore o un riferimento certo diventa un badge in quel punto. Il badge apre gli strumenti dell'immagine in un popover. | Incollare fra due parole e continuare a scrivere. Con due foto scrivere «la prima immagine». Aprire il badge: si può sostituire o censurare la foto corretta senza duplicare l'allegato né cambiare modalità. |
| CMP-016 | F12 | Un riferimento dubbio resta testo con una sottolineatura di suggerimento, senza associazione automatica. | Con due foto plausibili scrivere «quella con l’errore». Ignorare il suggerimento: nessuna foto scelta al posto dell'utente, testo invariato. |
| CMP-017 | F3, F13 | Da campo vuoto un comando esplicito in linguaggio naturale può cambiare modalità. «Salva come task» prepara nella chat e nel composer un nuovo task del progetto, senza salvarlo né avviarlo. | Digitare il comando da solo: compaiono le opzioni del task, la coda resta invariata. Citare il comando in una spiegazione non cambia modalità. |
| CMP-018 | F13 | «Programma l'invio al reset» apre sopra il campo il pannello di `/schedule` con «Al reset» preselezionato. Nessun invio o programmazione implicita. Restano validi MSG-001…006. | Pronunciare il comando, controllare la selezione, chiudere senza confermare: nessun messaggio programmato e nessun comando al modello. |
| CMP-019 | F14 | Interpretare insieme, anche da un unico inserimento HEX, modalità, modello, ragionamento, direttive e programmazione iniziali. Precompilare i controlli modificabili, conservare la richiesta e i vincoli. Annullare l'interpretazione ripristina il dettato originale. | «Salva come task, usa Opus con ragionamento alto, fai una ricerca online sulle alternative a Monaco». Preparare il task con Ricerca, preservando la richiesta di ricerca. Nessun avvio. Provare anche «Programma l'invio al reset, riprendi il lavoro sul composer». |
| CMP-020 | F14 | Riconoscere il lavoro su altro ramo dello stesso progetto e predisporre realmente il ramo esistente o crearne uno nuovo per l'esecuzione, non solo aggiungere una frase al prompt. Rispettare RAM-004/007/016/017/018/021. La dettatura da sola non modifica Git. | Dettare un task su un nuovo ramo da main mentre la copia principale è occupata. All'esecuzione verificare ramo, base e cartella effettivi dell'agente, senza toccare il lavoro in corso. Ripetere con ramo esistente senza duplicarlo. |
| CMP-021 | F15 | Studio prepara per l’agente principale una prima richiesta strutturata con riferimenti risolti e vincoli conservati. Distingue la configurazione applicata dalle istruzioni ancora da eseguire. | Da un dettato su un task, un file e un ramo controllare il primo messaggio ricevuto da omp: riferimenti univoci utilizzabili senza ricerca preliminare, nessun comando duplicato né vincolo perso. |
| CMP-022 | F15 | Per un task su un nuovo ramo, creare il ramo e l’eventuale worktree solo alla partenza effettiva. | Salvare un task al reset: nessuna modifica Git. Annullarlo non lascia cartelle. Alla partenza di un altro task verificare la cartella e il ramo prima del primo prompt. |
| CMP-023 | F1, F16, F17 | Le richieste brevi senza segnali di comando vanno direttamente all’agente, senza un turno preliminare di classificazione, anche se il modello facoltativo è configurato. | Con classificatore lento o offline inviare «sì, procedi» e una richiesta breve e semplice in chat nuova. Confrontare tempi fino all’inoltro con funzione spenta e verificare zero richieste al classificatore. |
| CMP-024 | F17 | Con assistenza attiva, avviare il controllo durante la composizione se il messaggio è lungo oppure se il riconoscimento locale individua possibili comandi. | Provare un dettato lungo inserito in blocco e «Task al reset con Opus» breve. In entrambi i casi il controllo si attiva anche se Invio segue subito l’inserimento. |
| CMP-025 | F18 | Se il controllo non è concluso, il primo Invio lascia visibile il messaggio, indica la classificazione in corso e mostra sul pulsante «Premi nuovamente Invio per mandare così». Al completamento inviare il messaggio strutturato senza un altro gesto. La sola classificazione non autorizza l’invio. | Con risposta ritardata, premere una volta: nessuna partenza anticipata, poi un solo messaggio strutturato. Senza Invio la bozza resta nel campo. |
| CMP-026 | F18 | Una seconda pressione distinta durante l’attesa invia subito il messaggio originale senza applicare l’interpretazione pendente. Nessun doppio invio o effetto tardivo sulla bozza successiva. | Premere due volte rapidamente, poi scrivere una nuova bozza e far arrivare la classificazione precedente: un solo invio grezzo, nuova bozza invariata. Tenere premuto Invio non vale come seconda pressione. |
| CMP-027 | F19 | Se si invia subito l’originale, anche una richiesta operativa può passare a omp: preservare l’intenzione completa. Studio non esegue in parallelo né in ritardo l’azione delegata. | Dettare «Salvami un task per domani per correggere il login» e premere due volte Invio durante il controllo. omp riceve la richiesta di accodare, non il solo «correggere il login». Verificare un solo task, nessuna esecuzione immediata della correzione e nessun secondo salvataggio da Studio. |
| CMP-028 | F20 | All’incolla il badge mostra miniatura e nome automatico o personalizzato. I riferimenti riconosciuti nel testo mostrano la miniatura e conservano le parole scritte o dettate. Il nome assegnato permette di richiamare la foto più volte senza duplicarla. | Incollare due foto, chiamare la prima «Mac», poi dettare «Confronta la prima immagine con la seconda e torna a Mac». «la prima immagine» e «Mac» aprono la stessa foto. Nel messaggio inviato compaiono solo due allegati. |

## Immagini nel testo — requisiti attivi, da verificare

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-029 | F21 | Ogni citazione segue l’immagine, non la posizione. Riordino e inserimento aggiornano gli ordinali; la rinomina aggiorna i riferimenti per nome. Spostare un badge nel testo non cambia la foto citata. | Citare «la prima immagine» (Mac) e «la seconda» (Windows), inserire una foto in testa: diventano «la seconda immagine» e «la terza». «Mac» resta invariato finché non si rinomina la foto. Trascinare la citazione e verificare la stessa associazione nell’anteprima di invio. |
| CMP-030 | F21 | Sostituzione, censura e annotazione si riflettono in tutti i badge della foto. Cancellare una citazione non elimina l’allegato. Eliminare l’allegato segnala i riferimenti mancanti; annullare ripristina i collegamenti. | Citare due volte Mac, sostituire e censurare la foto: entrambe le miniature mostrano la copia aggiornata. Cancellare una citazione, poi eliminare Mac: il richiamo rimasto non passa a Windows. Annullare l’eliminazione e riaprire Mac dal richiamo. |
| CMP-031 | F21 | Gli ordinali espliciti dettati prima delle foto creano badge tratteggiati con pulsante di inserimento. L’incolla riempie il primo posto disponibile; si può anche scegliere direttamente il badge da riempire. | Dettare «la prima immagine e la seconda» prima di allegare. Incollare due foto in sequenza. Ripetere riempiendo prima il secondo badge con un clic e poi incollando la prima foto: nessun duplicato né scambio. |
| CMP-032 | F1, F22 | Con un solo allegato citato basta il badge nel testo. Da due allegati distinti, anche di tipo diverso, offrire una raccolta espandibile discreta senza ripetere miniature, nomi o peso a raccolta chiusa. Contare gli allegati, non le citazioni. | Citare due volte la stessa foto: nessun riepilogo. Aggiungere un PDF: il conteggio indica due e la raccolta mostra entrambi su richiesta. Rimuovere il PDF: resta solo la foto nel testo. |

## Contesto editor — requisiti attivi, da verificare

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-033 | F23 | Aprire un file non equivale a citarlo. Studio può usare le schede aperte per suggerire riferimenti locali, senza aggiungerne automaticamente l’elenco al messaggio. | Con dieci file aperti inviare «sì, procedi» e poi citare un solo file. Controllare il primo prompt ricevuto da omp, non soltanto la bolla: nessun elenco nel primo caso, solo il file richiamato nel secondo. Ripetere con invio grezzo. |
| CMP-034 | F23 | Per file, simbolo o selezione richiamati usare per impostazione predefinita un riferimento dinamico con percorso e coordinate pertinenti, senza copiare tutto il file. Permettere di fissare esplicitamente un’istantanea del contenuto scelto. | Preparare due task sullo stesso blocco, uno dinamico e uno con istantanea. Modificare il codice prima della partenza: il primo punta al codice corrente, il secondo conserva l’estratto originale distinguibile da quello attuale. |
| CMP-035 | F24 | Una selezione attiva nell’editor aggiunge automaticamente alla richiesta solo il riferimento al file e alle righe iniziale e finale, anche senza richiamo nel testo. Mostrare il riferimento come tag nel composer e nel messaggio inviato in GUI. Non includere il testo selezionato. L’istantanea di CMP-034 richiede una scelta esplicita. | Con dieci schede aperte selezionare le righe 12–27 di `file.txt` e inviare «sì, procedi». In GUI compare il tag `file.txt · righe 12–27`. Il prompt ricevuto da omp indica file e intervallo senza codice né elenco delle altre schede. Con la stessa selezione ripetere l’invio grezzo. Senza selezione, il solo cursore non aggiunge il tag. |

## Citazioni nel composer — requisiti attivi, da verificare

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-036 | F25 | Una citazione breve resta nella frase con uno stile riconoscibile. Una citazione più lunga o su più righe forma un blocco di testo leggermente più piccolo, sopra il relativo commento e nel punto di inserimento. | Citare «opzione B» dentro una frase, poi un passaggio di circa venti parole e una selezione su più righe. Solo la citazione breve resta in linea; ciascun commento segue il proprio blocco. |
| CMP-037 | F25 | Il blocco mostra al massimo due righe per impostazione predefinita. Se il contenuto eccede lo spazio, un clic espande la citazione completa. Il limite riguarda la visualizzazione, non l’estratto conservato. | In un composer stretto citare sei righe: se ne vedono due. Espandere e leggere tutte e sei, poi ricomprimere senza perdere testo né modificare la risposta. |

## Riferimenti condivisi — requisiti attivi, da verificare

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-038 | F26 | Una sola palette `@` cerca file, cartelle, simboli, task, messaggi, risultati degli strumenti, rami, commit e allegati disponibili. Distinguere le categorie e inserire il riferimento scelto senza eseguire l’oggetto citato. | Cercare `@composer` con un file e un task omonimi. Citare il task senza avviarlo e il file senza allegarne automaticamente il contenuto. |
| CMP-039 | F26 | Anche Hermes via MCP deve poter indicare riferimenti senza usare la palette. A parità di oggetto autorizzato, il riferimento ha lo stesso significato e lo stesso badge in Studio. Nessun accesso implicito a dati o azioni ulteriori (R-AGA-04/05/13/16). | Confrontare una citazione GUI e una da Hermes allo stesso oggetto autorizzato. Verificare che un titolo ambiguo non selezioni un oggetto arbitrario e che un riferimento fuori ambito non esponga dati. |

## Risposte degli agenti — requisiti attivi, da verificare

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-040 | F27 | Nelle risposte si può selezionare, copiare e citare una parte del testo, anche attraverso riferimenti interattivi. La selezione non attiva i collegamenti. | Selezionare dalla metà di una frase alla successiva attraversando un badge file. Copiare e citare: solo il passaggio scelto, nome del file leggibile una volta, nessuna apertura dell’editor. |
| CMP-041 | F27 | Nelle risposte di omp e Hermes i riferimenti univoci a file sono badge in linea. Un clic apre il file nell’editor alla riga o all’intervallo indicato, se presente. Nessuna apertura arbitraria tra omonimi. | Con due file omonimi, cliccare il percorso completo con riga e verificare file e posizione. Il solo nome ambiguo non seleziona il primo risultato. |
| CMP-042 | F27 | Un riferimento a un’anteprima identificata riapre con un clic la pagina corrispondente in Studio, non il sorgente HTML né l’ultima anteprima per convenienza. | Generare due anteprime, tornare alla prima risposta e aprire il suo badge. Verificare che si veda la prima anteprima, anche se la seconda è quella attiva. |
| CMP-043 | F28 | Un commit identificato apre il suo diff Git; un percorso riconosciuto delle impostazioni apre la sezione indicata. Nelle risposte usare riferimenti espliciti o risolti localmente, senza classificatore remoto. URL come link, comandi copiabili ma mai eseguiti al clic. | Aprire dalla risposta il diff di un commit precedente e poi Impostazioni → Accesso agenti. Copiare un comando senza eseguirlo. |
| CMP-044 | F28 | La selezione resta stabile durante lo streaming, anche fra paragrafi, elenchi e badge. Si può copiare con Ctrl/Cmd+C o trascinare l’estratto nel composer per citarlo. | Selezionare dal primo paragrafo a una voce di elenco mentre continuano ad arrivare frammenti. Copiare e trascinare: stesso estratto, senza testo aggiunto né apertura del badge attraversato. |

## Allegati evoluti — requisiti attivi, da verificare

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-045 | F29 | La modifica dell’immagine si apre nella colonna dell’editor, lasciando utilizzabile il composer. Per avere più spazio si usa il divisore esistente (COL-004/005), senza modale né comando dedicato a tutto schermo. | Aprire la modifica dal badge di una foto, allargare l’editor trascinando la maniglia e continuare a scrivere in chat senza perdere bozza o annotazioni. |
| CMP-046 | F30 | L’annotazione rapida funziona senza Studio Design. Nella stessa colonna, «Apri in Studio Design» porta esplicitamente immagine e annotazioni sulla lavagna completa, senza modale. Condividere gli oggetti di annotazione con il Laboratorio (S62) senza vincolare il motore di layout di S12. | Segnare due punti su una foto e scrivere in chat. Verificare l’invio senza aprire Design. In una seconda prova passare a Design: la bozza resta accessibile e i due punti si possono spostare separatamente conservando i riferimenti. La censura confermata non è un livello rimovibile. |

## R6 — Allegati, requisiti attivi da verificare

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-047 | F5, F30, F33 | Ritaglio, nomi, frecce, riquadri, ellissi, note e censura manuale opaca. Annullamento durante la modifica, anteprima della copia definitiva senza pixel coperti né metadati originali. Niente OCR o censura automatica. | Oscurare un nome su un PNG ad alta densità. Riaprire la copia destinata all’agente e verificare che il nome non sia recuperabile, anche passando a Design. Sorgente invariata. |
| CMP-048 | F31 | Clic per numerare, doppio clic per inserire anche il richiamo nel composer. Punti e aree richiamabili tramite dettato, trascinamento o `@`, anche con testo scritto prima. Evidenziazione reciproca, numeri coerenti e legenda ordinata. | Dettare due punti, associarli sulla foto, aggiungere il terzo con doppio clic e spostarlo. Verificare un solo screenshot e tre riferimenti corretti, senza doppio segnalino. |
| CMP-049 | F32 | Cattura di Studio, area o finestra anche esterna con scorciatoia globale configurabile. Resta l’incolla da strumenti nativi. Nessun invio implicito. | Su Mac e Windows catturare un’altra app con Studio in background, poi incollare uno screenshot nativo. Entrambi modificabili prima dell’invio. |
| CMP-050 | F34 | Allegare documenti interi, inclusi Excel, Word e PDF, senza selettori di porzioni. Resta distinta la selezione in Monaco. | Allegare un foglio di lavoro e un PDF multipagina, verificare che l’agente possa accedere ai documenti completi. |

## R7 — Miglioramento e ispezione, requisiti attivi da verificare

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-051 | F35 | Riscrittura separata dalla classificazione. Disattivata, su richiesta (predefinita), automatica per messaggi complessi o sempre. Livello iniziale B. | Un «sì» passa diretto salvo riscrittura su Sempre. In modalità manuale la classificazione da sola non riscrive il testo. |
| CMP-052 | F35 | A Ripulisci corregge il dettato, B Migliora precisa terminologia e struttura, C Potenzia propone aggiunte distinguibili da quanto richiesto. Preservare vincoli, badge e allegati. | «Migliora al massimo» usa C, «ripulisci soltanto» usa A e «manda così» evita la riscrittura, senza cambiare preferenze. |
| CMP-053 | F35 | Slider Originale/A/B/C visibile durante la revisione. Ogni versione parte dall’originale, è riutilizzabile e conserva le correzioni manuali. | Correggere B, passare a C e tornare a B: correzione intatta e nessuna nuova richiesta per B. |
| CMP-054 | F35, F36 | Precedenza singola richiesta, progetto, globale. Eredità dinamica. Se almeno una funzione è attiva globalmente, offrire la scelta alla prima apertura o creazione; dal menu contestuale del progetto in topbar si cambia o si ripristina l’eredità. | Impostare B globale, A sul progetto e C per un solo invio. Tornare ad A, poi ereditare e cambiare il globale. Nessun invito iniziale con entrambe le funzioni spente. |
| CMP-055 | F36 | Ispezione facoltativa nella colonna editor per chat e task: originale, elaborato, confronto e richiesta effettiva di Studio. Distinguere direttive, riferimenti, allegati e impostazioni operative. Stime di token, peso, contesto e costo solo con dati disponibili. | Confrontare le versioni di un task al reset: distinguere dati noti e risolti alla partenza. Chiudere senza inviare. Nessun costo zero inventato. |

## R8 — Assistente, requisiti attivi da verificare

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-056 | F37 | Configurazione dedicata con modello generativo condiviso oppure, in modalità avanzata, classificatore e riscrittore separati. Ripieghi compatibili e ragionamento dove supportato. Avviso unico alla prima attivazione sull’elaborazione prima dell’invio e sul consumo di token, senza livelli di privacy aggiuntivi. | Provare modello unico e coppia decisionale/generativo. Un modello solo decisionale non riceve richieste di riscrittura. Disabilitare l’assistente mantiene l’invio ordinario. |
| CMP-057 | F37 | Separare nelle statistiche le richieste e i consumi dell’assistente da quelli dell’agente principale, distinguendo attività senza doppi conteggi. | Classificare, migliorare e inviare: confrontare con gli utilizzi comunicati dal provider, inclusa una bozza mai inviata. |
| CMP-058 | F37 | Nessuna chiamata per carattere; riuso a parità di contenuto e contesto, annullamento delle analisi superate. Nessuna interferenza con il turno principale né perdita della bozza in caso di errore. | Durante lo streaming modificare un dettato, cambiare progetto e simulare risposta tardiva e indisponibilità. Misurare digitazione e invio rispetto all’assistente spento. Nessuna modifica alla nuova bozza. |

## Passaggio nell'app — nessuna dismissione autorizzata

| ID | Esito previsto | Destinazione o vincolo |
| --- | --- | --- |
| CMP-003, R-MI-92 | Spostato | Opzioni e modifica dei task nel composer; prima del passaggio inventariare ogni azione e confermare separatamente la dismissione della schermata. |
| MSG-001…006 | Mantenuto | Programmazione nella stessa sessione; segnalare gli allegati non programmabili, mai scartarli in silenzio. |
| COM-005, COM-011 | Mantenuto | Continuità fra macchine e scelta di file sulla macchina della sessione non sono invio ad altro progetto. |
| ASK-006, ASK-009, ASK-013, ASK-014 | Mantenuto | Note e foto delle domande restano associate alla richiesta, non diventano messaggi della chat. |
| PERF-007, PERF-017 | Mantenuto | Digitazione disponibile all'avvio, cambio rapido di progetto senza mescolare bozze né perdere focus. |

## Stato dell'implementazione (2026-12-17)

Implementato nel codice dell'app; verificato con `npm run check` (0 errori), `npm test` (2538/2538), `cargo check` e test Rust di `prompt_helper_ops`/`capture`, più harness Vite con IPC simulato (`ricerca/compose-preview.html`).

| ID | Stato | Verifica eseguita |
| --- | --- | --- |
| CMP-003, CMP-019 | Implementato: task preparato in overlay, non in coda fino a Salva/Avvia | Harness: apertura da seme, titolo dal testo, «Torna alla chat» |
| CMP-015…016, CMP-028…037 | Implementato (badge, ordinali, posti, citazioni) | Test `composer-doc`, `composer-draft`; nessuna prova visiva con 5 foto |
| CMP-038, CMP-039 | Implementato (`@ref:`) | Test `reference-syntax`, `reference-palette` |
| CMP-040…044 | Implementato (pillole, citazione, selezione in streaming) | Test `markdown-references`; harness: pillola file con riga |
| CMP-045…048 | Implementato; passaggio a Studio Design predisposto, non verificato (S12 assente) | Test `photo-editor` (17) |
| CMP-008, CMP-017…027, CMP-051…058 | Implementato | Test `prompt-intent`, `composer-assistant-store`, test Rust; nessuna chiamata reale al modello |
| CMP-049 | Implementato; overlay area/finestra non provato su macchina reale | `cargo check`, test `capture` |
| Domanda al posto del composer, dock integrato | Implementato | Harness: domanda nel riquadro, riduzione nel bordo superiore |
| Timeline e richiesta fissata | Implementato | Test `timeline`; harness: richiesta fissata a destra, tacche |

Restano da provare nell'app reale: composer stretto con chat standard (raccolta delle modalità nel menu «Chat»), messaggio di 500 parole con 5 foto, movimento ridotto.

## Ripresa dalla chat vuota — 2026-12-18

Fonte: richiesta «ok secondo me ci siamo, possiamo portare nel progetto reale» sulla quarta anteprima **Coda · Riprendi il lavoro**. Requisiti attivi, approvazione distinta dalla verifica. Restano validi CMP-003, CMP-009…014, CMP-060…061 e MSG-001…006. Non cambia la semantica della coda né l'autorizzazione ad avviare un lavoro.

| ID | Requisito | Scenario |
| --- | --- | --- |
| CMP-062 | Logo omp e composer completo nella chat vuota, indicazioni nel campo. La conversazione attiva conserva il piede. | Aprire una chat, scrivere, inviare e continuare a leggere durante lo streaming. |
| CMP-063 | Ripresa adattiva per progetto: singole richieste se poche, recenti, programmate e argomenti se numerose. Bacheca espandibile sotto il composer con gruppi richiudibili, allegati e selezione multipla. | Confrontare una nota, due incarichi distinti e undici segnalazioni correlate. Nessuna coda vuota o di un altro progetto. Agente → Coda conserva l'ordine operativo; editor a destra invariato. |
| CMP-064 | Ogni riga distingue modifica, modello, dettagli, avvio esplicito e programmazione rapida, reversibile finché in attesa. | Ispezionare direttive, scegliere orario o reset, annullare, tentare un avvio già programmato. Nessun doppio invio o avvio implicito. |
| CMP-065 | Scegliere i riferimenti e preparare con omp una discussione o un incarico unico con originali e allegati, senza eseguirlo. Suggerimenti soltanto per contenuti affini. | Usare un modello economico, rivedere il nuovo incarico e scegliere Opus al reset. Conservare le fonti. Due task estranei non suggeriscono un'unione. |
| CMP-066 | Transizione riducibile chat/task, bozza sospesa riconoscibile e ritorno al lavoro dopo la modifica. | Scrivere, aprire un task, salvare o tornare senza perdere la bozza. A movimento ridotto il passaggio resta immediato. |

Verifica 2026-12-18 (componenti reali Svelte in Vite isolato, coda fittizia, nessun dispatch): code da 0, 1, 2 e 11 task, colonna da 380/685/760 px; chat attiva senza ripresa; bacheca per argomento con «Altre richieste»; selezione, citazione, discussione e bozza unica con fonti; bozza parcheggiata e ripresa; programmazione a orario, conferma di avvio con bozza e annullamento. Prove automatiche: `task-home`, `home-row`, `task-home-request` e regressioni coda/bozze; Rust `prompt_helper_ops`. Restano da provare nell'app desktop la chiamata reale al modello per l'unione e l'avvio effettivo.

## Pulizia di design della chat — 2026-12-18

Fonte: audit in anteprima `proto/audit-design-chat.html` (locale), 140 punti D001…D140 da 10 subagenti; l'utente li ha letti uno per uno a voce. Citazioni: «Il resto dei punti che hai scritto ti sembrano allineati alle richieste che ho fatto qua, considerali pure da fare». Requisiti attivi, approvazione distinta dalla verifica.

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-067 | «Il trigger del thinking cambia larghezza, sì è da correggere» | Ruolo, modello e thinking hanno larghezza stabile: cambiare livello o ruolo non sposta i controlli vicini. Popover thinking al massimo 300 px («possiamo anche ridurlo tipo al massimo di 300»). | Trascinare lo slider da off a max: «Obiettivo» resta fermo. |
| CMP-068 | «Possiamo mettere un'icona, tipo una persona [...] o se ci sta, come dici tu» | Il selettore del ruolo non si riduce mai a un pallino senza nome: nome visibile, oppure icona persona con il ruolo nel tooltip. Menu ruolo largo come da DESIGN.md con modello·thinking leggibile. | Colonna 471–565 px: il ruolo attivo si riconosce. |
| CMP-069 | «io voglio che il testo dentro il badge sia grande quanto il testo fuori [...] non può non avere padding [...] quel cambiamento deve essere animato» | I badge inline del composer restano grandi quanto il testo con padding; l'interlinea dell'editor li contiene; se un badge cambia l'altezza della riga il cambio è animato e riducibile. Sostituisce la proposta D006 di rimpicciolirli. **Sostituito da CMP-087 il 2026-12-28.** | Incollare e rimuovere una foto a metà paragrafo: nessuno scatto, a movimento ridotto cambio immediato. |
| CMP-070 | «è da rivedere anche dove nel composer viene scritto cosa sta facendo [...] sembra una frase buttata lì a caso vicino ad altri pulsanti [...] ghost» | Lo stato dell'agente nel bordo del composer è un'etichetta distinta dai pulsanti, a larghezza stabile, troncata con tooltip; le strisce sopra il composer condividono geometria e ingresso animato. | Turno con subagenti, coda e obiettivo: la barra resta su una riga e il composer non salta. |
| CMP-071 | «ho notato prima che hai usato subagenti, ma nel composer non venivano mostrati» | I subagenti lanciati dall'agente compaiono nel vassoio del composer anche se avviati in background. Estende VSUB-009. | Lanciare 10 subagenti in background: il vassoio li mostra finché lavorano. |
| CMP-072 | «non riesco a gestirlo solamente dalla tastiera [...] non posso premere invio e confermare quello già selezionato» | La scelta della compattazione si completa da tastiera: focus all'apertura, Invio conferma la selezione, frecce e 1/2/3 scelgono; una colonna nelle colonne strette. | `/compact`, Invio, Invio: parte la compattazione selezionata senza mouse. |
| CMP-073 | «se riuscissimo a togliere completamente la scrollbar, visto che c'è la barra del progresso [...] che quella lì faccia entrambi i ruoli»; scelta nel modulo: rotaia unica, clic = salto | Nella conversazione la scrollbar nativa sparisce: la rotaia delle tacche ha un cursore trascinabile sempre visibile, il clic fuori dal cursore salta in quel punto. Le altre aree tengono la scrollbar nativa con spazio riservato. | Sessione lunga: trascinare il cursore, cliccare la rotaia, usare rotella e PgUp; la colonna non cambia larghezza. |
| CMP-074 | «il modulo ask [...] aggiungi nota o immagine [...] mi sembra tanto grezzo» | Nota e immagine del modulo Ask in una riga discreta coerente con i campi del progetto, raggiungibile da tastiera. | Rispondere a una domanda con nota e immagine solo da tastiera. |
| CMP-076 | «mando il messaggio compact e scelgo il tipo e la chat sembra subito poi scrivibile invece sta ancora compattando» (2026-12-23); questionario: «Scrivi e invii normalmente» | La riga «Compattazione…» resta fino alla fine vera, con il tempo. I messaggi scritti intanto compaiono in chat con «Parte appena finisce la compattazione» e partono da soli, in ordine. Li tiene Studio: omp ne accetta uno solo e lo esegue anche dopo uno Stop. | Due messaggi inviati durante `/compact snapcompact`: restano in attesa, poi il primo avvia il turno e il secondo entra in coda. |
| CMP-077 | Questionario 2026-12-23: riga con il tempo e Stop | Durante la compattazione il composer offre Stop: annulla, la conversazione resta com'era e i messaggi in attesa tornano nel composer. | Stop con un messaggio in attesa: nessun errore, nessun turno avviato. |
| CMP-078 | Questionario 2026-12-23: «Solo la riga» | A fine compattazione l'esito sta solo nella riga: «Conversazione compattata · 223k → 87k token». Se omp non riesce lo si vede, con il suo motivo. | `snapcompact` su una chat troppo corta: errore di omp, nessun «completata». |
| CMP-079 | Utente, 2026-12-24: «adesso c'è talmente tanta roba che il livello di thinking è da scorrere verso destra per riuscire a leggerlo. E assolutamente a sistemare» | La barra del composer non scorre: ruolo, modello e thinking sono sempre in vista e il livello di thinking si legge per intero. Se manca spazio cedono gli altri elementi, raggiungibili altrove (menu Chat o «…», cerchio del contesto, tooltip). Precisa CMP-061; restano CMP-067 e CMP-070. | Chat da 360 a 820 px, agente fermo e al lavoro, nome di modello lungo: livello intero, nessuno scorrimento, altezza uguale prima e dopo l'invio. |

Esclusi dall'utente il 2026-12-18: D013 (bersagli di clic sotto 24 px: «più una cosa da mobile, non tanto per l'utilizzo desktop»), D056 (menu rami su touch: «Su touch e tastiera non ce ne frega»), D058 (logo della chat vuota sul gradiente: «è l'unica cosa colorata, dà un po' di accento»). Tutti gli altri punti dell'audit sono approvati; la regola della striscia di divergenza delle copie è registrata in `multi-istanza.md`.

**CMP-073 — regressione del 2026-12-18.** Segnalazione: «Come provo ad aprire questa sessione nella GUI o quando ho mandato il messaggio […] crascia». Verificare che all'apertura di una conversazione e al successivo invio le tacche si aggiornino senza interrompere la chat. Il log di Studio delle 19:18:33 UTC registra `effect_update_depth_exceeded` durante `onTimelineMarks`.

**Prova parziale CMP-073, 2026-12-18:** WebKit con Vite, `Chat` e `AgentSession` con storico isolato e senza trasporto RPC: 24 tacche all'apertura, 25 dopo Invio dal composer, bolla visibile e chat attiva. Non verificata la sessione originale nell'app installata.

**CMP-088 — 2026-12-28.** Sostituisce CMP-075 e precisa CMP-065. Fonti: «io non voglio vederli dalla coda nè da nessuna parte (tipo remote) ma i dati devono restare per l'agente tipo immagini e simili»; «togliamo gli originali dalla coda al salvataggio, togli l'interruttore […], togli anche l'opzione di riscrittura da avviare a mano, lasci solo il testo completo e quando faccio salva se ho nelle impostazioni l'assistente riscrittura attivo per i task si occupa lui di riscriverlo»; rimozione confermata con «sì ti confermo, perfetto procedi». Tavola «Unione dei task» V1.

| Elemento di CMP-065/075 | Esito |
|---|---|
| Testi e immagini degli originali | mantenuti nel task unito, senza ID; immagini rinumerate |
| Originali in coda ed eliminazione affidata all'agente, con interruttore | rimossi: li toglie Studio al salvataggio, con «Annulla» |
| «Unisci con <modello>» | rimosso: riscrive la preparazione «Al salvataggio», con regole per le unioni e conferma |
| Elenco «Richieste originali» | rimosso per le nuove unioni; resta per i task già salvati con riferimenti `@ref:task:` |

Requisito: titolo provvisorio immediato («X e altre N»), poi quello restituito dalla riscrittura o, senza riscrittura, dal generatore. Se il testo cambia, l'agente riceve anche i testi di partenza in un blocco che la chat non mostra. Un originale modificato o avviato dopo la selezione non viene tolto. Scenario: unire tre task, due con foto; salvare; in coda e su Remote resta una riga; «Annulla» rimette i tre al loro posto; accettare la riscrittura e avviare: messaggio pulito in chat, originali disponibili all'agente. Stato: attivo, implementato il 2026-12-28; da provare nell'app.

**Prova parziale CMP-088, 2026-12-28:** WebKit con Vite, `TaskEditor`, `TaskHomeRow` e `TaskSaveNotice` reali, scrittura su disco simulata. Tre task, due con foto: testo senza ID, immagini rinumerate, una sola riga dopo Salva, originali al loro posto dopo Annulla; con testo riscritto il messaggio spedito porta gli originali nel blocco nascosto. Regressioni in `test/task-home-request.test.ts` e `test/task-editor-sync.test.ts`. Non provati: riscrittura e titolo con un modello reale, Remote, seconda macchina.

**CMP-075 — 2026-12-21. Sostituito da CMP-088 il 2026-12-28.** Estende CMP-065. Fonte: «quando unisco più task in un solo incarico dovrebbe aggiungere come opzione o come ultimo messaggio nel prompt di dire quando ho finito il lavoro o quando ho finito di raccogliere informazioni dai task originali cancellarli, perché se no rimangono lì». Requisito: l'incarico unito termina con la richiesta all'agente di eliminare dalla coda gli originali (`project_tasks` delete, ID elencati) a fine lavoro o dopo averne raccolto le informazioni; un interruttore nell'editor la toglie o la rimette, e «Unisci con…» non la perde. Scenario: unire due task, avviare l'incarico, a fine lavoro i due originali non sono più in coda; con l'interruttore spento restano. Stato: attivo, implementato, non verificato sul percorso reale.
 
**Prova CMP-076…078, 2026-12-23:** `AgentSession` collegata a un processo omp reale su una copia di una sessione da 222k token: in corso dopo 60 ms, 222k → 87k in 1,8 s, nessun «sessione occupata», due messaggi partiti in ordine; Stop con messaggio restituito e nessun turno. Regressioni in `test/agent-session-recovery.test.ts` e `test/compact-mode.test.ts`. Causa: omp risponde a `/compact <tipo>` appena lo riceve e compatta dopo. Da provare nell'app.

**Prova CMP-079, 2026-12-24:** WebKit, `Chat` reale con sessione e IPC simulati, chat da 320 a 820 px, layout dell'utente e di fabbrica, progetto normale ed esterno, agente fermo e al lavoro, nome di modello lungo. Prima: thinking fuori di 53–137 px a 760–820 px con l'agente al lavoro. Dopo: livello intero in ogni caso, stessi 44 o 74 px di altezza prima e dopo l'avvio del turno, controlli fermi passando da `off` a `max`. Sotto i 400 px il nome del modello può ridursi al logo. Provati il menu «…», Piano e «A margine» accesi. Da provare nell'app installata.

## Task GUI — V2, 2026-12-27

Fonte: sessione 01a2b8a1, Studio Design `task-dall-idea-all-avvio` V2, S-01…06 e conferma «ok implementa pure completamente». Requisiti attivi. Prototipo e implementazione non equivalgono a verifica nell'app.

| ID | Fonte e decisione | Scenario |
| --- | --- | --- |
| CMP-080 | S-01/02, «due soluzioni diverse»: Nuovo task sotto il composer centrale a chat vuota e in testata durante la conversazione. Conversione discreta, linguaggio naturale invariato. | Aprire con clic e Ctrl+Alt+K, anche durante streaming, Ask e compattazione; tornare alla risposta senza perdere focus o allegati. |
| CMP-081 | S-03/04, «solo il pulsante d'avvio lo fa partire». Riga in modifica, frase interattiva, testo lungo, direttive attive fuori dal testo e ricerca con /. | Modificare testo, modello e direttive di un task lungo da tastiera, senza avviarlo. |
| CMP-082 | S-04, «salvare sempre alla chiusura». Sostituisce solo l'anteprima obbligatoria di CMP-004: ispezione facoltativa. | Invio a capo; Esc chiude prima il menu. Esc, X, Torna alla chat e Ctrl+Invio salvano senza conferma. Nessuna voce vuota, errore recuperabile e annullamento finché in coda. |
| CMP-083 | S-05, «possiamo fornire i tre livelli»: preparazione facoltativa per progetto con modello scelto, manuale o automatica, Redattore, Ricercatore, Analista. | Salvare subito, recuperare contesto anche da conversazioni consentite, file e decisioni, suggerire skill e direttive. Modifica, annullamento, errore e riavvio non perdono l'originale. |
| CMP-084 | S-05/06, «se c'è troppo poco spazio in larghezza li metterei uno sopra l'altro». | In modifica e all'avvio manuale confrontare originale e proposta modificabile, scegliere suggerimenti e versione, salvare senza avviare o avviare una sola volta. Nessuna modifica dell'editor; senza proposta valida non attendere. |
| CMP-085 | Utente, 2026-12-28: «noto un rallentamento da quando premo invio […] a quando effettivamente lo manda». | Con Invio bolla e svuotamento del campo sono immediati; controllo del ramo e contesto corrono insieme, dopo. Rifiuto o errore riportano il testo nel campo. |
| CMP-086 | Utente, 2026-12-28: «il messaggio "skill invocata..." ha senso che lo mostriamo? secondo me no». | `/skill:x adesso` mostra solo il messaggio dell'utente, dal vivo e riaprendo la chat (omp salva solo le istruzioni della skill). |
| CMP-087 | Utente, 2026-12-28: «perché nel composer della companion se scrivo un comando con lo slash aumenta l'altezza tra le righe?»; correzione confermata con «sì va bene applica la correzione». Sostituisce CMP-069. | I badge hanno le misure delle targhette GRA-015 e stanno nella riga da 24 px: inserirne o toglierne uno, in chat e nel companion, non cambia l'interlinea né l'altezza del testo. |
| CMP-089 | Utente, 2026-12-29: «la A è quella che dà più continuità», «ok, implementa pure […] microinterazioni all'hover». Confermata «Chat · Immagini inviate» V2, S-01…04. Attivo. | Inviare tre righe con zero, una e due foto. Stessa interlinea, badge come nel composer al posto del nome, senza striscia esterna. Ogni richiamo apre la propria foto anche da tastiera; foto non citate dentro la bolla. Verificare nomi lunghi, ingresso, hover, focus, pressione e movimento ridotto. |
| CMP-090 | Utente, 2026-12-30: «scrivo "/pu" e mi suggerisce come primo "computer" e come secondo la skill "pubblicazione-progetto" quando il comando computer non l'ho mai usato mentre la skill la uso tutti i giorni […] l'ordine dovrebbe autocompletarmi con quello che uso più spesso». Attivo. | Nella palette `/` il nome scritto per intero viene primo, poi gli usi degli ultimi 30 giorni (USO-007, anche dai computer in linea), poi chi comincia con la query, i comandi prima delle skill, l'ordine del catalogo. Scrivere `/pu`: prima `pubblicazione-progetto`, poi `computer`. Con la raccolta dell'uso spenta contano solo gli usi fatti da quando la finestra è aperta. Esteso a Studio Remote il 2026-12-30 («sistemalo anche su studio remote»): stesso ordine, con gli usi contati dal computer che esegue la chat e i comandi inviati dal telefono compresi. |

**Verifica parziale CMP-089, 2026-12-29.** Vite e Chrome, `UserMessage` reale con `openImage` intercettato: 94 px per tre righe con 0/1/2 foto anche dopo ricarica. Verificati nome lungo, foto senza testo, clic, Tab e Invio, hover, pressione, fuoco e movimento ridotto. Prova in Design V2 S-01…04 e `test/user-images.test.ts`. Non provato l’invio al modello nell’app desktop. La memoria dei riferimenti è locale agli ultimi 400 messaggi indicizzati; senza corrispondenza le foto sono in fondo alla bolla.

**CMP-089, 2026-12-30.** Utente: «perché il messaggio fatto partire da task fa vedere l'immagine così separata col nome file nel testo invece del badge con anteprima come è normale nel composer?», «ok fixa». Anche avviando dalla coda, il badge resta nella frase. Verifica: `test/task-prepared-attachments.test.ts` superato con modifica, nomi uguali, rilettura e direttive. Vite/WebKit, `UserMessage` isolato dopo serializzazione e formattazione del task: una miniatura nel badge, nessuna immagine separata. Non verificato il lancio desktop. I vecchi task senza posizioni salvate conservano la presentazione precedente.

### Verifica parziale del 2026-12-28 — CMP-080…084

- CMP-080…082: prova WebKit dei componenti con IPC isolato, chat vuota a 640 px, apertura dal pulsante e dalla riga, testo multilinea, `/plan` fuori dal testo, crescita a 538 px su 768, Esc prima sulla palette e poi sul task, Ctrl+Invio, X, ritorno, annullamento della modifica, chiusura a vuoto ed errore di scrittura. Il testo resta modificabile dopo l'errore. Prove automatiche in `home-row`, `task-editor-draft`, `task-editor-sync`, `task-prepared-attachments` e `tasks-store`.
- CMP-083…084: `task-preparation`, `task-preparation-context`, `composer-assistant-store` e test Rust `task_context` e `prompt_helper_ops` per fonti, isolamento, revisioni e validazione. In WebKit con risposta del modello simulata: salvataggio, proposta pronta in modifica e invalidazione al primo cambiamento. Confronto a 740 e 420 px, selezione di una skill e riferimenti nella versione scelta.
- Restano da verificare nella finestra desktop la scorciatoia globale, i cambi di stato durante streaming, Ask e compattazione e l'intero percorso con un provider reale fino all'avvio. Nessun requisito chiuso sulla sola base del prototipo.
- CMP-085…086: `test/agent-session-recovery.test.ts` e `test/notices.test.ts`; nel browser con IPC simulato bolla dopo 17 ms dall'Invio. Ritardo con due computer veri da provare.
- CMP-087: WebKit con Vite, `ComposerEditor` reale a 600 px, tre righe con un badge nella seconda, per ogni tipo di badge in linea: altezza uguale al solo testo (72 px, scarto sotto 0,1 px). Prima della compensazione allegati e citazioni aggiungevano 1 px. Da rivedere nella finestra desktop.
- CMP-090: `test/command-suggestions.test.ts` (`/pu`, senza usi, nome intero, alias, conteggio immediato); Remote in `relay/web/test/suggest.test.ts` e `test/usage.test.ts`. Con due computer e nella finestra desktop da provare.

## Lettura dei task nella chat vuota — 2026-12-30

**CMP-093 · attivo**, precisa CMP-063, CMP-064 e CMP-081. Studio Design «Task in bacheca» V4, variante A, S-01…14. Utente: «preferisco il "Leggi", sia in elenco che in bacheca. procedi pure con questa implementazione». «Leggi» dopo l'estratto apre il Markdown selezionabile, «Mostra meno» lo richiude. Titolo, anteprima e matita modificano; solo Avvia esegue. In bacheca i metadati si allineano al testo e vanno a capo. La coda laterale non cambia.

Scenario: con una bozza nel composer leggere più task, copiare il testo senza aprire l'editor, richiudere da tastiera, modificare dalla matita, selezionare un gruppo e poi una parte, cambiare vista e citare i task. Verificare anche allegati, direttive lunghe e un orario programmato.

Verifica CMP-093, 2026-12-30: Studio Design «Task in bacheca» V4, `check_spec` S-01…14. WebKit con `Chat`, composer e task reali, sei richieste di esempio, IPC isolato e callback di avvio/modifica tracciate. Elenco e bacheca, colonne da 260 e 342 px senza sbordi, tastiera, Markdown selezionabile, due letture aperte, 210 ms o nessuna animazione con preferenza disattivata. Verificati anche passaggio di vista con bozza e selezione parziale, citazione, Discuti, Confronta, richiesta di unione, miniature e programmazione visibile. Superati i 48 test `home-row`, `task-home` e `task-home-request`. Nessun avvio reale di agenti.

## Messaggi in attesa — 2026-12-30

**CMP-092 · attivo**, precisa CMP-060, CMP-064 e CMP-070. Studio Design «Messaggi in attesa» V4, C2, S-01…04: «i comandi dentro la bubble […] a destra», «ok meglio, implementa pure». In chat, sopra il composer, una bolla a destra per messaggio, con momento di invio esterno e azioni interne quadrate da 26 px. Scenario: accodare uno steer e due follow-up, richiudere e riaprire, anticipare un follow-up, modificarne uno e ritirare l'ultimo. Con domanda aperta resta il conteggio compatto; a coda vuota non resta nulla.

Verifica CMP-092, 2026-12-30: WebKit con `QueueChips` e `ComposerTray` isolati, tre messaggi, chiusura e anteprima, domanda, anticipo, modifica dal testo e dalla matita, ritiro. Otto azioni misurate a 26 × 26 px. `queue-restore` e `queue-replication` superati. Non provato il turno desktop con agente collegato.

## Decisioni aperte

- CMP-049: confermare come individuare il composer di arrivo con più finestre o progetti aperti.

- CMP-038/039: concordare sintassi testuale e identificatori MCP, ricerca consentita e gestione dei riferimenti non risolti. Distinguere il prompt di un lavoro da un seguito nella chat o dalla risposta a un modulo Ask.

- CMP-033…035: come gestire riferimenti dinamici non più risolvibili.

- S06/S35, CMP-010…014: definire errore di salvataggio e passaggio tra task in modifica. Lo spostamento fra progetti proposto da S06 è escluso da F2.
- CMP-009: distinguere la disposizione di riferimento da un cambio del predefinito per nuove installazioni. Non sovrascrivere preferenze esistenti.
- CMP-019/020/022: come scegliere nome e base se omessi, gestire collisioni e mantenere il contesto se il ramo cambia. Nessuna autorizzazione implicita a commit, push o merge.
- CMP-024…027: definire soglia, modifica della bozza in attesa, errore del classificatore e impostazioni che devono precedere il turno (es. scelta del modello). La delega a omp non autorizza due esecutori. Distinguere la preparazione del prompt dal Prewalk della sessione (PRW-001…006).
- S01/S02, CMP-015…019/056…058: confrontare regole locali, modelli decisionali e generativi su dettati italiani con HEX, correzioni, negazioni e riferimenti ambigui. Misurare latenza e consumi prima della scelta tecnica.

Riferimenti consultati il 2026-12-16: [OpenCode Go](https://opencode.ai/docs/go#decision-models) elenca Jev, Gemini Decision e GPT 6 Luna Decision. [OpenAI Decisions](https://developers.openai.com/api/docs/guides/decisions) documenta l'API, non dimostra l'inclusione nell'abbonamento ChatGPT. Nessuna prova con credenziali utente.

## Verifica parziale del 2026-12-17 — chat (sessione 01a28421)

- CMP-059/060: WebKit, componenti reali con IPC simulato, registrazione di `proto/studio-dialogo-iii.html`: 227 operazioni (16 + 202 + 9), 29 gruppi storici chiusi. Salto a una risposta Ask con apertura e ritorno al fondo. Su 220 turni sintetici: secondo blocco di codice raggiunto a 76 px dal bordo superiore, 300 righe montate e ritorno al fondo con Esc. Nel turno attivo: 5 operazioni visibili su 9, espansione a 9 e citazione di `$ echo 5` nel campo.
- CMP-010…014/061: a 368 px, passaggio da risposta a «Prepara un task» e ritorno con testo «Prova di ritorno» conservato. Prova separata con 500 parole e cinque PNG: cinque allegati, nessuno scorrimento orizzontale del campo in WebKit e Chrome (in Chrome con movimento ridotto). Test mirati: `composer-doc`, `task-editor-draft`, `transcript-index`, `timeline`, `tool-group-34`, `ask-history`, `reveal`.
- Queste prove non chiudono i requisiti: non coprono il riavvio nativo, i permessi di cattura, la consegna al provider, le tecnologie assistive o la frequenza dei fotogrammi.

**CMP-091 · attivo · 2026-12-30** (estende CMP-032 a tutti i composer). Utente: «nel composer della companion la gestione delle immagini non è ancora come nel composer in chat, mi mette il badge ma mi mette anche l'immagine in anteprima sopra, se cancello il badge non mi rimuove l'anteprima sopra voglio un unico modo ovunque». Companion (nuovo task e risposta), editor del task e Studio Remote: badge nel testo, nessuna riga di miniature, raccolta `ComposerCollection` solo quando serve. Come in chat, cancellare il badge non elimina l'allegato (CMP-030): resta la voce discreta «1 allegato». Scenario: incollare un'immagine nel Companion: compare solo il badge.

## Lavoro parallelo e Pausa — 2027-01-02

Studio Design «Lavoro parallelo e Pausa» V2, proposta A, S-01…S-12. Utente: «sì ok implementa tutto». Con omp precedente alla 19.9.2 i comandi non compaiono.

**CMP-094 · attivo.** A turno in corso il menu di invio offre «Esegui in parallelo», valido per un solo messaggio. Nel Piano è disattivato e dice perché. Scenario: scelgo la voce e invio; parte un lavoro parallelo, il turno continua e l'invio successivo torna alla modalità abituale.

**CMP-095 · attivo.** In A margine, a risposta pronta, «Fallo fare» avvia un lavoro parallelo con domanda e risposta, che la copia dell'agente altrimenti non vede. Scenario: il riquadro si chiude e in chat compare la riga del lavoro.

**CMP-096 · attivo.** Pausa accanto a Stop sospende agente, subagenti e lavori paralleli; «Riprendi» la toglie. Un comando già partito finisce e la chat lo dice. I messaggi inviati in pausa partono alla ripresa. Stop resta visibile, ferma il turno e toglie la pausa. Scenario: pausa durante un comando, messaggio, Stop: il messaggio torna nel composer e quello dopo parte subito.

Verifica CMP-094…096, 2027-01-02: `Chat` reale in WebKit con IPC simulato a 340, 480 e 630 px (invio in parallelo, Piano, A margine, pausa, Stop in pausa, fine del lavoro, omp precedente); omp 19.9.2 reale con modello finto per coda, Stop e ripresa in pausa. `agent-session-recovery.test.ts`. App desktop da provare.
