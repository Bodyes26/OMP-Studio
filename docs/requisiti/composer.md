# Composer GUI — registro dei requisiti

Discussione del 2026-12-16. I requisiti attivi indicano l'indirizzo approvato, non l'implementazione. Nessuna verifica del nuovo flusso eseguita. S01–S08 e le schede collegate restano fonti di proposte, non specifiche approvate in blocco.

## Fonti — utente, 2026-12-16

- F1: «il 95% dei messaggi sarà testo normale come questo […] l’interfaccia in più non deve finire a rompere le scatole»; «deve esserci nel momento in cui facciamo quel “di più”».
- F2: «nei composer della gui no, stai scrivendo su questo progetto e qua rimane». Scelta tra progetti riservata al Companion.
- F3: «scrivo sempre nello stesso composer ma mentre scrivo posso scegliere se salvarlo come task e nella gui mi compaiono tutte le opzioni del task, così da togliere la schermata apposta e avere un solo punto d’ingresso».
- F4: «l’anteprima di quello che parte va benissimo nel salvataggio dei task o come info prima di mandare un messaggio diretto in chat».
- F5: «per allegati evoluti sono d’accordo con tutto», in riferimento alla proposta B della stessa discussione.
- F6: «la scrittura intelligente possiamo anche valutare più possibilità […] tipo jev»; riferimento: https://shapeshiftui.vercel.app/. Non autorizza l'invio di bozze a servizi esterni.

## Requisiti attivi e prove da eseguire

| ID | Fonte | Requisito | Scenario |
| --- | --- | --- | --- |
| CMP-001 | F1 | Il testo normale resta il percorso principale, senza passaggi o pannelli aggiuntivi obbligatori. | Scrivere o dettare una discussione che menziona task e orari mentre arriva una risposta. Nessun cambio di modalità, spostamento del cursore o conferma in più per inviare in chat. |
| CMP-002 | F2 | Il composer GUI resta nel progetto corrente. Nessun invio ad altra chat di progetto né trasferimento della bozza ad altro progetto dal composer. Companion invariato. | In A citare B, cambiare progetto e tornare. La bozza resta di A; né la citazione né il cambio preparano un invio a B. |
| CMP-003 | F3 | Nello stesso campo si sceglie esplicitamente di preparare un task del progetto, con tutte le opzioni oggi disponibili. Obiettivo: un solo ingresso, senza schermata separata. | Da testo e due immagini passare a task, configurare modello e direttive, tornare indietro senza perdita né invio. Verificare anche la stabilità durante sincronizzazione (R-MI-92). |
| CMP-004 | F4 | Anteprima di quanto prepara Studio al salvataggio dei task e su richiesta prima dell'invio diretto. Distinguere le parti risolte solo all'avvio. | Con direttive e immagini confrontare anteprima e richiesta preparata. Chiudere l'anteprima non invia. Non attribuire a Studio le istruzioni interne del provider. |
| CMP-005 | F5 | Preparare immagini e catture con ritaglio, oscuramento, annotazioni numerate, nomi, OCR e contesto selezionabile. | Oscurare un nome, correggere l'OCR, segnare due punti. Nella copia inviata e nei dati di accompagnamento non ricompare il nome; sorgente invariato. |
| CMP-006 | F5 | Scegliere pagine PDF, righe di log, colonne e porzioni di file; per il codice distinguere percorso, contenuto e selezione. | Da un PDF di 40 pagine selezionare 2 e 19, poi un intervallo di log e due colonne. Controllare che gli esclusi non arrivino nel messaggio. |
| CMP-007 | F2, F5 | Citare messaggi, strumenti, task e progetti senza eseguire azioni sugli originali. | Citare due passaggi, un comando fallito e un task di B: ordine e rientri conservati, coda e progetto attivo invariati. |

## Passaggio proposto, non ancora eseguito

| ID | Esito previsto | Destinazione o vincolo |
| --- | --- | --- |
| CMP-003, R-MI-92 | Spostato | Opzioni e modifica dei task nel composer; prima del passaggio inventariare ogni azione e confermare separatamente la dismissione della schermata. |
| MSG-001…006 | Mantenuto | Programmazione nella stessa sessione; segnalare gli allegati non programmabili, mai scartarli in silenzio. |
| COM-005, COM-011 | Mantenuto | Continuità fra macchine e scelta di file sulla macchina della sessione non sono invio ad altro progetto. |
| ASK-006, ASK-009, ASK-013, ASK-014 | Mantenuto | Note e foto delle domande restano associate alla richiesta, non diventano messaggi della chat. |
| PERF-007, PERF-017 | Mantenuto | Digitazione disponibile all'avvio, cambio rapido di progetto senza mescolare bozze né perdere focus. |

## Decisioni aperte

- S06/S35: mentre si modifica un task esistente, come proteggere la bozza chat? Sospensione, ripresa, durata e allegati. Lo spostamento fra progetti proposto da S06 è escluso da F2.
- S01/S02, F6: confrontare regole locali, classificazione locale e Jev facoltativo su dettati italiani con HEX, frasi negative, immagini riordinate e riferimenti ambigui. Decidere cosa diventa badge, cosa resta suggerimento e quali dati possono uscire prima dell'invio.
- S08/S37/S40: definire dettaglio dell'anteprima, controlli locali, eventuale revisione a consumo e stime. Nessuna scelta di modello approvata.
