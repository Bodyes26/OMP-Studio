# Controllo della risposta - registro dei requisiti

**Origine:** task S29 (schede M53, M430, M448). **Approvazione:** questionario del 2026-12-22, scelta «Pulsante «Controlla» più segnalazione automatica della lista».

| ID | Stato | Requisito | Scenario |
| --- | --- | --- | --- |
| CRI-001 | Attivo, 2026-12-22 | Sotto una risposta conclusa «Controlla» confronta i punti chiesti con la risposta. Parte solo con il clic: nessuna chiamata a un modello senza richiesta. | Tre richieste, una svolta con un comando, una solo promessa, una omessa: tre righe con tre stati diversi. |
| CRI-002 | Attivo, 2026-12-22 | Stati: affrontato, risposto (domande), solo dichiarato, prova superata, contraddetto, non menzionato, non verificabile. Un'azione è «affrontata» solo con una modifica o un comando riuscito del turno; il testo «fatto» non basta. | Risposta «fatto» senza strumenti: «solo dichiarato». Test eseguito prima dell'ultima modifica: «prova superata». |
| CRI-003 | Attivo, 2026-12-22 | Studio ricontrolla ciò che dice il modello: richiesta e frase citate devono esistere, la prova deve essere una chiamata del turno. Un punto con richiesta inventata sparisce. | Citazione inesistente: nessuno stato positivo. |
| CRI-004 | Attivo, 2026-12-22 | Un clic porta alla frase, al file o al comando. | Riferimento a una modifica: si apre il file. Riferimento a un comando: la riga della chat viene evidenziata. |
| CRI-005 | Attivo, 2026-12-22 | Senza modelli, sotto l'ultimo turno compaiono le voci della lista di lavoro rimaste aperte; sotto ogni turno quelle tolte o abbandonate senza completarle. | Lista di tre voci, una completata, una tolta, una aperta. |
| CRI-006 | Attivo, 2026-12-22 | Sono parte della richiesta anche le risposte ai questionari del turno e, per messaggi come «procedi», il messaggio precedente dell'agente. | «Procedi» dopo un piano in due punti: il controllo valuta i due punti. |

Escluso per scelta: frasi sbiadite finché non hanno una prova (M53), controllo automatico a ogni risposta.

L'esito resta in memoria finché Studio è aperto.

## Verifica

| Data | ID | Scenario ed esito |
| --- | --- | --- |
| 2026-12-22 | CRI-001…003, CRI-006 | `test/turn-review.test.ts` superato: tre richieste con tre esiti, citazioni e prove inventate, verifica superata da una modifica, «procedi», questionari. |
| 2026-12-22 | CRI-001, CRI-002 | Prompt reale su `deepseek-v4.1-flash` (9 s), turno di esempio con cinque punti: affrontato, solo dichiarato, non menzionato, contraddetto (CSS modificato), risposto. Tutti corretti. |
| 2026-12-22 | CRI-004, CRI-005 | Chat vera nel browser con dati e IPC simulati: apertura del file, evidenza di comando e frase, voci aperte e tolte, errore, chiusura. |
| — | Tutti | Da provare nell'app sulla Nightly, su un turno reale. |
