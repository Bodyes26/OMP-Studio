# Comunicazioni dentro Studio — registro dei requisiti

Ambito: ogni punto in cui Studio parla all'utente o gli chiede qualcosa (conferme, avvisi di esito, selettori di file e cartelle). Esclusi i moduli `ask` dell'agente (`docs/requisiti/ask.md`) e le notifiche di sistema, che restano al sistema operativo (COM-018).

## Fonte e direzione approvata

2026-12-02, utente: «non mi piace che nella coda dei task tasto destro su un task -> elimina task apra una dialog di conferma standard del sistema operativo. L'avevo notato sto dialog anche in altre situazioni, non mi piace che ci siano alcune richieste fatte fuori dall'interfaccia di Studio. non voglio neanche che mi proponi un dialog apposta e lo sostituiamo ovunque e basta, secondo me ogni momento dove esce ha bisogno di una sua soluzione, tipo per l'elimina task servirebbe una conferma inline secondo me.»

2026-12-02, utente, sulla proposta interattiva `proto/native-dialogs.html` (17 casi, oggi contro proposta): «ok mi sembrano tutte comunicazioni a posto (tranne la coda dei task […] intendo la coda dei task della colonna sinistra di Studio con Agente)». Il caso 1 è stato ridisegnato sulla coda della colonna Agente; gli altri sono approvati come proposti.

Inventario di partenza (2026-12-02): `@tauri-apps/plugin-dialog` in 12 file frontend (`ask`, `message`, `open`) e `tauri_plugin_dialog` in `src-tauri/src/browser_live.rs`.

## Requisiti

| ID | Stato | Requisito | Scenario concreto |
|---|---|---|---|
| COM-001 | attivo, approvato 2026-12-02 | Studio non apre finestre di dialogo del sistema operativo per chiedere, confermare o avvisare. Ogni punto ha una soluzione propria, nella superficie dove nasce l'azione; nessuna finestra generica unica che sostituisce tutte le altre. | Nessuna chiamata a `ask`, `message`, `open` del plugin dialog nel codice; ogni caso sotto ha la sua forma. |
| COM-002 | attivo, approvato 2026-12-02; dal menu contestuale vale COM-019 | Elimina task (Agente → Coda, menu contestuale o `Canc`): la riga del task diventa la conferma, «Eliminare questo task?» con il titolo, Annulla (fuoco iniziale) ed Elimina in rosso; altezza invariata; `Esc` o clic fuori annullano; una sola conferma aperta per volta. | Tasto destro su un task della colonna Agente → Elimina: la riga mostra la domanda, Elimina la piega e il conteggio scende. |
| COM-003 | attivo, approvato 2026-12-02 | Elimina prototipo del Laboratorio: popover ancorato alla scheda con revisioni e file che si perdono e «Elimina definitivamente»; l'errore di eliminazione resta nello stesso popover con «Riprova». | Errore `EBUSY`: il popover mostra il motivo, nessuna seconda finestra. |
| COM-004 | attivo, approvato 2026-12-02 | Cambio Terminale ↔ GUI con lavoro vivo: popover sotto lo switch della testata che nomina il lavoro in corso, con «Resta sul terminale» e «Interrompi e passa alla GUI». | `npm test` in corso, clic su GUI: il popover dice «omp sta eseguendo npm test». |
| COM-005 | attivo, approvato 2026-12-02 | Continua la chat su un'altra macchina: una scheda decisione prende il posto del composer (sagoma della scheda domanda) con «Viaggiano / Restano qui», il modello sostitutivo scelto da un select e i passi dello spostamento in corso. | Modello assente sul Mac: il select propone il predefinito del Mac; «Continua» mostra allineamento, trasferimento, ripresa. |
| COM-006 | attivo, approvato 2026-12-02 | Modifiche locali da ripristinare: avviso fermo in cima alla colonna Git con i file, «Ripristina» e «Più tardi» (che lascia un punto ambra sulla scheda Git); l'errore di ripristino resta nello stesso avviso con «Riprova». | Apertura del progetto con un'istantanea pendente: nessuna finestra, avviso nella colonna Git. |
| COM-007 | attivo, approvato 2026-12-02 | Spostamento bloccato (macchina non raggiungibile, modello assente, agente al lavoro, domanda in attesa, file non salvati, conflitto, allineamento): la scheda decisione di COM-005 mostra il motivo e l'azione che lo risolve; con agente al lavoro attende e parte da sola, con «Annulla attesa»; se lavora questa chat propone anche «Interrompi e continua» (R-MI-101, 2026-12-30). | File non salvato: elenco e «Salva tutto e continua». |
| COM-008 | attivo, approvato 2026-12-02 | Esiti dello spostamento che chiedono un intervento dopo (modifiche su entrambe le copie, bloccate, riportate indietro, restate, sessione non riaperta, sola lettura): riga d'esito persistente nel transcript con l'azione concreta, finché non la si archivia o il problema sparisce. | Pulizia non confermata: riga ambra «Modifiche su entrambe le copie» con «Apri Git su PC Windows». |
| COM-009 | attivo, approvato 2026-12-02 | «Continua sul Mac» della chat spostata: l'errore compare sotto il pulsante nel riquadro, che diventa «Riprova». | Destinazione che rifiuta: testo tradotto, riquadro aperto. |
| COM-010 | attivo, approvato 2026-12-02 | Creazione di corsia o prototipo: scheda in creazione nella riga corsie; in errore resta in rosso con popover «motivo, Riprova, Scarta». | Cartella del prototipo già esistente: scheda «non riuscita», Riprova. |
| COM-011 | attivo, approvato 2026-12-02 | Allega file o cartella: palette sopra il composer con sfogliatore, selezione multipla, sulla macchina della sessione. Il trascinamento dal file manager resta. | Sessione sul Mac guardata da Windows: la palette mostra il disco del Mac. |
| COM-012 | attivo, approvato 2026-12-02 | `Ctrl+O`: palette di apertura rapida con ricerca sui file del progetto; un percorso assoluto passa allo sfogliatore. | «totals» + Invio apre `src/ordini/totals.ts`. |
| COM-013 | attivo, approvato 2026-12-02 | Apri cartella come progetto: lo sfogliatore entra nel popover del selettore progetti, segna i repository git, permette di scegliere la macchina. | Apertura di una cartella del PC abbinato senza lasciare il selettore. |
| COM-014 | attivo, approvato 2026-12-02 | Cartella dei progetti (Impostazioni): campo con completamento e sfogliatore piegato sotto la riga; si salva solo con «Usa questa cartella». | Cambio della cartella senza finestre. |
| COM-015 | attivo, approvato 2026-12-02 | Configurazione iniziale, passo Progetti: lo sfogliatore è il contenuto del passo, con i repository trovati in evidenza. | Primo avvio: scelta della cartella dentro il passo. |
| COM-016 | attivo, approvato 2026-12-02 | Esporta prototipo: destinazione precompilata (ultima usata per progetto o Download), «Cambia» apre lo sfogliatore nel popover, esito con «Mostra nel Finder / Esplora risorse». | Esportazione in un clic nella cartella usata l'ultima volta. |
| COM-017 | attivo, approvato 2026-12-02 | Upload chiesto da una pagina nel browser gestito: pannello agganciato al fondo della vista browser che nomina l'origine della richiesta e i tipi accettati; Annulla risponde alla pagina con un elenco vuoto. | `localhost:5173` chiede un PDF: il pannello lo dice e filtra i file. |
| COM-018 | attivo, approvato 2026-12-02 | Notifiche di sistema e richiesta del permesso di notifica restano al sistema operativo. | Turno concluso con Studio in secondo piano: notifica di sistema come oggi. |
| COM-019 | attivo, chiesto il 2026-12-28: «vorrei che la conferma di elimina fosse in linea sul menù contestuale del click destro, non che devo andare a cercarmi col mouse il pulsante nella card» | Elimina task dal menu contestuale: la voce diventa la domanda, con Annulla (fuoco iniziale) ed Elimina, e il menu resta aperto dov'è. `Esc` torna alla voce, un clic fuori chiude il menu. `Canc` sulla riga segue ancora COM-002. | Tasto destro su un task → Elimina task → Elimina, senza spostarsi dal menu. |

## Verifiche

| Data | Requisiti | Scenario e risultato | Prova |
|---|---|---|---|
| 2026-12-02 | COM-001…COM-017 | Implementazione completa; nessuna chiamata al plugin dialog in Studio (`rg plugin-dialog src src-tauri/src` vuoto). Test automatici superati: `pending-restore`, `session-move-safety`, `path-browser`, `quick-open`, `lane-creations`, test Rust di `fs_browse` e dell'upload del browser. Prova d'interfaccia sui due sistemi non ancora eseguita: i requisiti restano aperti fino a quella. | `npm run check`, `npm test`, `cargo test --lib` (804) |
