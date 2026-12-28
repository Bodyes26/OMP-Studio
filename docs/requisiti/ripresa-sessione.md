# Ripresa della sessione: file e anteprima — registro dei requisiti

## Fonti

- Utente, 2026-12-09: «se c'erano file o anteprime aperte quando è stata chiusa si riaprissero in automatico» (diario 2026-12, commit 51f3197).
- Scelta della stessa sessione: i tab ripristinati si aggiungono a quelli correnti senza chiuderne nessuno, per non perdere modifiche non salvate; ricordo per sessione in localStorage, ultime 200 sessioni.
- Review pre-1.11.0, 2026-12-10 (`docs/PLAN.md`, RV11-13…17): l'utente ha approvato D-R3 («i tab ereditati da prima della ripresa non entrano nel ricordo finché l'utente non li riapre o li attiva»).

## Requisiti attivi

| ID | Requisito | Scenario |
| --- | --- | --- |
| RSE-001 | Riprendendo una sessione dallo storico si riaprono i file, il file attivo e l'anteprima che erano aperti nella corsia quando la sessione è stata lasciata. Chat e terminale allo stesso modo. | Sessione con due file e un'anteprima aperti, si passa a un'altra e si riprende la prima: tornano i due file e l'anteprima. |
| RSE-002 | I tab già aperti restano: nessun tab si chiude alla ripresa. | File con modifiche non salvate aperto, ripresa di un'altra sessione: il file resta aperto con le sue modifiche. |
| RSE-003 | Il ricordo di una sessione contiene solo i suoi tab: quelli già aperti prima della ripresa non vi entrano finché l'utente non li attiva; chiuderli li toglie. Riprese ripetute non fanno crescere i tab ricordati. | Corsia con `a`, ripresa di B salvata con `c`: il ricordo di B resta `c`. Dieci riprese alternate di A e B: nessuna crescita. Attivando `a` dopo la ripresa, `a` entra nel ricordo di B. (Sostituisce il ricordo «unione» del 2026-12-09, D-R3.) |
| RSE-004 | La ripresa tocca la superficie della corsia solo se è un'anteprima: browser interno e diagramma restano visibili. | Browser interno aperto, ripresa di una sessione con file e senza anteprima: il browser resta. |
| RSE-005 | Il ricordo vale nella macchina, corsia e cartella in cui è nato: ripresa altrove, la sessione riparte senza riaprire file di un'altra radice. | Sessione nata in un worktree e ripresa sulla Principale: nessun file riaperto. |
| RSE-006 | Un cambio di tab fatto prima che la sessione della corsia sia registrata viene ricordato appena la sessione c'è. | Tab aperto subito dopo l'apertura della chat: riprendendo la sessione più tardi il tab torna. |
| RSE-007 | Si ricordano le 200 sessioni usate più di recente; riprendere una sessione conta come uso. | 200 sessioni ricordate, ripresa della più vecchia, poi una nuova: sparisce la seconda più vecchia, non quella ripresa. |
| RSE-008 | Riprendendo una sessione la conversazione compare una volta sola: gli ultimi messaggi già a schermo non spariscono e non vengono riscritti mentre arriva il resto. (Utente, 2026-12-28: «la apre subito in chat dove era arrivata, poi rifà tipo un caricamento della conversazione togliendo e riscrivendo i messaggi».) | Sessione di più pagine ripresa dallo storico: si vede subito la fine e lo storico precedente si aggiunge sopra, senza salti. |

## Verifica

| Data | ID | Scenario eseguito ed esito |
| --- | --- | --- |
| 2026-12-10 | RSE-003, RSE-006, RSE-007 | `test/session-open-items.test.ts` (corsia simulata con lo stesso `SessionOpenItemsTracker` dell'app): ricordo di B invariato dopo la ripresa e dieci riprese alternate; tab ereditato attivato, chiuso e riattivato; cambio prima della registrazione della sessione; sfratto per uso. Verde. |
| 2026-12-10 | RSE-005 | Stesso file di test: il ricordo porta macchina, corsia e cartella; ambiti diversi non coincidono. La scelta di non ripristinare è in `restoreSessionOpenItems` (`+page.svelte`); prova nell'app da fare sulla Nightly. |
| 2026-12-28 | RSE-008 | `test/agent-session-recovery.test.ts`, «Ripresa senza riscrivere la conversazione»: due pagine dalla più vecchia, la coda resta visibile e le sue righe conservano l'id dopo il subentro. Prova nell'app da fare sulla Nightly. |
| — | RSE-001, RSE-002, RSE-004 | Da provare nell'app sulla Nightly con le correzioni RV11. |
