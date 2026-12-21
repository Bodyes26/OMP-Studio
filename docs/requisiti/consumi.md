# Consumi e lavoro senza presidio — modalità lenta, S38–S41

Fonte: discussione del 2026-12-21, task 8972a559-f47b-46c9-b884-12e23d70f2fc e S38–S41. «Non voglio qualcosa che devo controllare sempre io di attivare o no»; «è un equilibrio che avrà bisogno di tempo e statistiche». Decisioni iniziali in `docs/DECISIONS.md` (253a1f68, 46a5641b). Q1–Q12 indicano le risposte al modulo unico del 2026-12-21. Nessuna approvazione implicita per i punti non risposti.

Stato di tutti gli ID: attivi, scelte di prodotto approvate in discussione. Implementazione e verifiche reali non eseguite. Solo Studio, senza modifiche a omp o Pi. Gli scenari sono prove da eseguire, non risultati.

## Modalità lenta e S39

| ID | Fonte del 2026-12-21 | Requisito e scenario di accettazione |
|---|---|---|
| CNS-001 | Protezione adattiva; Q1 | Tutte le quote misurabili, con correzione nelle impostazioni. Studio confronta ritmo e rinnovo, l’agente decide cosa delegare. Senza storico usa la finestra corrente. Confrontare consumo stabile, picco breve e rischio persistente di esaurire 5 ore in 30 minuti: aumentare progressivamente la delega e ridurla quando il rischio rientra, senza rallentare artificialmente il turno. |
| CNS-002 | «10% dell’utilizzo del modello intelligente farebbe tipo check»; Q2–3 | Con 10% e un’ora al reset, delegare il grosso ai soli ruoli e modelli autorizzati, privilegiando quote indipendenti note. Nessuna nuova API a pagamento. Se la quota è condivisa o ignota, niente deleghe motivate solo dal risparmio. Controllare le nuove assegnazioni dove possibile, senza promettere tetti per subagente. |
| CNS-003 | Riserva: lavoro; priorità: corrente; Q4 | Nessuna riserva personale. Con 8% e 30 minuti residui, dare priorità al lavoro in corso: avvisare prima di un altro avvio manuale sulla stessa quota a rischio, Lab incluso. Rinviare automatici differibili e «non prima di», rivalutare al miglioramento. Non spostare in silenzio orari precisi, bloccare quote indipendenti o indebolire le riserve delle automazioni. |
| CNS-004 | Dati: continuità | Se il reset si sposta, ricalcolare. Se sparisce la lettura, mostrare quota ignota, mantenere la strategia e non dedurre il rinnovo dall’orologio. Senza prima lettura lavorare normalmente, ferme le protezioni esistenti. |
| CNS-005 | Fallback: revisione; ripresa automatica | Una pubblicazione già autorizzata può proseguire in fallback. Se resta un controllo riservato ad Astra, anche a subagenti terminati, il fallback non può chiudere il lavoro. Al rinnovo verificato riprendere automaticamente solo nella sessione ancora aperta, invariata e senza domande. Provare anche riapertura di Studio, modifiche concorrenti e domanda aperta: serve conferma. Dimostrare questa garanzia prima di affidarle lavori critici. |
| CNS-006 | Q5 | Indicatore con ritmo, esaurimento stimato, reset e motivo dell’attesa o delega. Al cambio di strategia, modello o attesa compare anche una riga in chat. Possibile proseguire normalmente per quel lavoro. |
| CNS-007 | Q6 | Su ogni macchina esecutrice conservare per 30 giorni quota, durata, deleghe, fallback, correzioni esplicite e residuo al reset. Provare scadenza, due lavori simultanei e consumo esterno: non attribuire consumi indistinguibili né conservare copie aggiuntive di prompt o codice. |

## S38, S40 e S41

| ID | Fonte del 2026-12-21 | Requisito e scenario di accettazione |
|---|---|---|
| CNS-008 | S38, indipendenti; Q7 | Usare la coda esistente segnalando probabili richieste di intervento. Su tre task, una domanda nel secondo ferma il terzo anche dopo riavvio. Solo lavori indipendenti già autorizzati altrove possono proseguire se la quota lo permette. Nessuna risposta automatica o seconda istanza per aggirare il blocco. |
| CNS-009 | S38, Q8 | Una ricorrenza di sola conferma presenta una domanda in Studio e Companion senza agenti o comandi. Alla ricorrenza successiva scade la precedente: una risposta tardiva non recupera azioni arretrate. |
| CNS-010 | S40, Q9 | Prima dell’invio distinguere peso del contesto preparato, allegati e cronologia. Confrontare continuazione, sintesi e ripartenza senza cambiare la chat. Su sessione lunga con cambio provider, mostrare denaro solo con tariffe note e cache solo se documentata. Consuntivi per lavoro, corsia e Lab senza doppioni, mai zero inventati. |
| CNS-011 | S40, Q10 | Con quattro lavori confrontabili mostrare solo misure; da cinque consentire un intervallo indicativo. Avvisare se la stima mette a rischio la quota del lavoro corrente o supera un limite esplicito. |
| CNS-012 | S41, Q11–12 | Esperimento separato, solo su richiesta. Approvare ogni volta casi, provider, sorgenti inviabili e spesa massima. Copie isolate senza credenziali né soluzione visibile, da rimuovere alla fine. Non partire senza isolamento o limite applicabile. Nel pilota distinguere fix riproducibile, caso ambiguo e ambiente mancante: solo il primo conta per il giudizio. Eventuali dieci casi solo dopo il pilota. Nessuna selezione automatica del modello. |

## Punti aperti e prove

Da determinare con misure: soglie di intervento e rientro, affidabilità dei dati per quota condivisa, criteri di somiglianza dei lavori. Da verificare nel solo Studio: controllo delle deleghe in corso, riconoscimento del cambio modello, persistenza dei controlli obbligatori e ripresa senza duplicare azioni, isolamento e limite di spesa di S41. Le fasce tariffarie differite non sono definite. Nessun benchmark autorizzato dalla discussione.

Per ogni prova futura registrare data, ID, scenario reale, esito e riferimento alla prova.
