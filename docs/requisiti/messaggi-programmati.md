# Messaggi programmati — registro dei requisiti

## Stato

Implementato il 2026-12-01 nella chat GUI. Non e' la coda dei task: il messaggio resta della sessione.

## Fonti

- Utente, 2026-12-01: omp 19.4 ha `/schedule` e va valutato come invio posticipato di un messaggio normale, non come un task.
- Utente, 2026-12-01: «aggiungiamo il comando alla gui, come goal, per cui se lo scrivo compare sopra il composer una interfaccia per impostare quando far partire il messaggio»; se omp non lo gestisce in rpc, «lo gestisce studio» e «fa l'invio nella sessione a tempo debito».
- Utente, 2026-12-01: se si sta per mandare un messaggio e la finestra del provider e' finita, chiedere se aspettare il reset oppure mandarlo subito e passare ai fallback.
- Utente, 2026-12-01: aggiungerlo anche «come comando grafico da poter aggiungere facoltativamente al composer».

## Requisiti

| ID | Requisito | Scenario |
| --- | --- | --- |
| MSG-001 | `/schedule` nella chat GUI apre il pannello sopra il composer e non arriva al modello. | Si scrive `/schedule 2h riprendi i test`: il pannello e' compilato, il modello non riceve quella riga. |
| MSG-002 | Studio parcheggia il testo e lo invia nella stessa sessione allo scadere. Un turno in corso lo accoda. | La chat e' aperta, anche non in primo piano: il messaggio parte. Se l'agente sta rispondendo, entra in coda. |
| MSG-003 | Se l'orario passa mentre Studio e' chiuso, il messaggio non parte da solo. | Si riapre dopo l'orario: la striscia dice che e' passato e «Invia ora» e' esplicito. |
| MSG-004 | «Al reset» usa la finestra del modello aperto in quella chat, piu' 30 secondi dopo che torna libera. | La finestra e' finita: il messaggio aspetta; quando e' di nuovo libera parte dopo la grazia. |
| MSG-005 | Prima di un invio normale, se la finestra di quel modello e' finita, si chiede se aspettare il reset o inviare subito. | «Invia ora» manda il messaggio e lascia agire i ripieghi di omp. «Aspetta il reset» lo parcheggia. Gli allegati non vengono programmati. |
| MSG-006 | Il comando si puo' fissare nel composer e non compare di fabbrica. | In Impostazioni, Comandi si aggiunge «Programma messaggio»; senza quel pin la barra resta com'era. |

## Verifica

| Data | ID | Esito |
| --- | --- | --- |
| 2026-12-01 | MSG-001…004 | `test/scheduled-message.test.ts`: grammatica, orari, perso a Studio chiuso, grazia del reset. App desktop non esercitata. |
| 2026-12-01 | MSG-005, MSG-006 | Codice del composer e voce di catalogo senza `defaultPlacement`. Prova sull'app ancora da fare. |
