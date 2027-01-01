# Studio Remote mobile — registro dei requisiti

**Data dell'accordo:** 2026-11-01. **Decisione:** Gate R48 in [DECISIONS.md](../DECISIONS.md); elenco multi-macchina (R-REM-17…24) nel Gate R50 del 2026-11-22.
**Piano operativo:** «Piano Studio Remote mobile — Gate R48» in [PLAN.md](../PLAN.md).
**Anteprima approvata:** [remote-mobile-anteprima.html](remote-mobile-anteprima.html), struttura «B — Elenco espandibile», copia versionata del prototipo `proto/studio-remote-b-espandibile.html`. Dati e comandi dell'anteprima sono simulati; il tema chiaro serve solo alla revisione, l'app reale segue il tema di Studio.

Questo documento è la fonte di verità dei requisiti concordati. «Attivo» significa vincolante; implementazione e verifica sono indicate separatamente. Ogni verifica va registrata con data, scenario, risultato e riferimento alla prova. I riferimenti `anteprima: nomeFunzione` indicano le funzioni del file di anteprima che mostrano il comportamento atteso.

## Fonti e motivazione

L'utente non era convinto dell'interfaccia di Remote, «soprattutto da mobile». Dopo un confronto con Codex Remote, Claude Code, Cursor, GitHub Copilot, Replit e Happy, sono state provate tre strutture (A lineare, B espandibile, C spazio di progetto) e la B è stata approvata con iterazioni successive.

Citazioni dell'utente dalla discussione del 2026-11-01:

- **F1 — Scopo:** «Studio Remote è principalmente l'interfaccia dove controllo e termino il lavoro quando sono lontano dal computer o quando devo far partire un lavoro urgente».
- **F2 — Un progetto per riga:** «un progetto c'è una sola volta nell'elenco, che abbia una richiesta da intervenire, stia lavorando o sia fermo [...] quando sono dentro un progetto vedo la sessione attiva e posso volendo nel menù vedermi lo storico delle sessioni». Con più rami: «mi deve fare quel passaggio in più».
- **F3 — Questionario UX:** solo progetti aperti in Studio; ordine richieste → al lavoro → fermi; richiesta unica aperta direttamente «deve essere chiaro in che ramo mi ha messo»; con più rami e nessuna richiesta scelta esplicita del ramo; verifica tramite «solo le anteprime generate, non andare a vedere il codice specifico o file diff»; Git e pubblicazione si chiedono all'agente, con aggiornamento di Remote se il ramo si chiude; avvio urgente sia dal progetto sia globale; messaggi in coda per impostazione predefinita con reindirizzamento esplicito; passaggio rapido anteprima/chat; una macchina alla volta; ramo chiuso con esito leggibile; segnalazione di richieste altrui senza spostare la vista; progetto chiuso con vista conservata; configurazione sintetica nel composer; «Studio, ma più arioso e touch».
- **F4 — Mobile first:** «del messaggio non si legge nulla [...] DEVE ESSERE PENSATO MOBILE FIRST».
- **F5 — Struttura B:** «l'espansione dei rami della B mi piace»; «confermiamo B»; «Va bene x per chiudere chat, freccia per tornare indietro da anteprima»; nessuna barra di sezioni e nessuna vista Attività: «di sicuro non gli dedico più spazio».
- **F6 — Nuovo lavoro:** progetto facile da scegliere; «poter salvare il task in coda, non farlo partire per forza»; «impostazione del modello/ruolo». Sulla conversazione: «non ha molto senso che per continuare una chat mi chiede su quale ramo continuare ma su nuova chat non mi chiede su quale ramo».
- **F7 — Quote:** «mostrare rapidamente le quote d'utilizzo, sia come informazione generale alla macchina sia dettaglio del provider sui progetti al lavoro»; «vanno benissimo mostrate le barre dei provider in uso e premuto mostra tutti i provider configurati come fa il popover di studio».
- **F8 — Disposizione di Nuovo lavoro:** progetto e «nuovo worktree» al 50% sulla stessa riga, ruolo/modello al 100% sotto, con il livello di ragionamento «con icona a barre come col composer (senza testo)».
- **F9 — Selettore modello:** «riusare i componenti di studio ove possibile»; «anche remote adesso aveva un modo credo carino per mostrare e selezionare modello»; risultato «molto meglio, confermiamo questo».
- **F10 — Coda:** «vorrei poterli gestire quindi avviarne uno, modificarlo in tutte le sue impostazioni o cancellarlo [...] potrei sempre avviare un task su una nuova worktree». Scelte: coda dentro il progetto, modifica nello stesso pannello di Nuovo lavoro, impostazioni aggiuntive immagini e direttive, conferme risolte dal telefono.
- **F11 — Rimozioni:** confermate con domanda dedicata il 2026-11-01 (tabella «Cutover»).
- **F12 — Remote multi-macchina (2026-11-22):** «se uno ha due macchine e sono tra di loro collegate [...] deve farmi vedere come vedo dal computer l'elenco dei progetti che è su una macchina, che sull'altra, o che sono su entrambi, ma la definizione è sempre un singolo progetto, non un singolo progetto per ogni singola macchina». Scelte nel modulo della stessa sessione: l'elenco lo unisce la PWA con lo stato che ogni macchina manda già al relay; via il selettore della macchina; glifo della barra di Studio sulla riga; apertura come sul computer (R-MI-24); coda con ogni lavoro una volta sola e con la sua macchina; Nuovo lavoro con la macchina usata per ultima; storico unito; macchina spenta ancora utilizzabile per mettere in coda; quote per macchina; comandi fra computer chiusi sul canale del telefono; implementazione diretta senza anteprima. **Non scelti:** auto-avvio comandato dal telefono e «Continua su…» (spostamento di sessione, R-MI-14).
- **F13 — Revisione grafica mobile (2026-12-19):** valori grafici condivisi con Studio («così anche se facciamo modifiche qua su studio ce le ritroviamo uguali sul remote»), larghezza della chat stabile dopo risposta e anteprima, nomi dei progetti a 17 px. Dettaglio in «Revisione grafica mobile del 2026-12-19».
- **F14 — Salvataggio rapido in coda (2026-12-19):** «Da remote, voglio un modo rapido per salvare un qualcosa in coda». Scelti «Metti in coda» con un tocco e «Salva come lavoro» dal composer, progetto sempre chiesto. Dettaglio in «Salvataggio rapido in coda».

Le fonti complete sono nella conversazione di progetto del 2026-11-01 e nel diario `docs/diario/2026-11.md`.

## Stato dei requisiti

| ID | Stato del requisito | Implementazione | Verifica |
|---|---|---|---|
| R-REM-01 | Sostituito il 2026-11-22 da R-REM-17 (F12) | — | — |
| R-REM-02 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-03 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-04 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-05 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-06 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-07 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-08 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-09 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-10 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-11 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-12 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-13 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-14 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-15 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-16 | Attivo, approvato il 2026-11-01 | Codice scritto il 2026-11-01 | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona») |
| R-REM-17 | Attivo, approvato il 2026-11-22 (F12); sostituisce R-REM-01 | 2026-11-22: `identity` pubblicata da `projectCopyIdentity.ts`; PWA `multiMachine.ts` (`groupProjects`), `HomeView`, `ProjectRow`, `MachineGlyph`; `machine.svelte.ts` rimosso | 2026-11-22: test di raggruppamento in `relay/web/test/multiMachine.test.ts` e di identità in `test/remote-multimachine.test.ts`; prova con due macchine reali e telefono da fare. 2026-12-28: la chiave usa anche l'identità ricordata prima della lettura git (`resolveGitIdentity`, la stessa regola della barra); test in `test/remote-multimachine.test.ts` |
| R-REM-18 | Attivo, approvato il 2026-11-22 (F12) | 2026-11-22: `lastUsedAt` da `Project.lastOpened`; apertura, rami uniti e macchina nell'intestazione della chat | 2026-11-22: test della copia da aprire; prova reale da fare |
| R-REM-19 | Attivo, approvato il 2026-11-22 (F12) | 2026-11-22: `machineId`/`updatedAt` pubblicati, `options.machineId` validato in `taskCommands.ts`; coda unita e instradamento in `work.svelte.ts`; Studio rifiuta `run_task` di un lavoro assegnato a un'altra macchina | 2026-11-22: test di fusione, instradamento e validazione; prova reale da fare. 2026-12-28, segnalazione dell'utente «mi conta doppio i task dei progetti che sono in multi-istanza»: corretta l'identità mancante che divideva le copie (R-REM-17); «Salva come lavoro» conta la coda unica, test in `relay/web/test/quickSave.test.ts` |
| R-REM-20 | Attivo, approvato il 2026-11-22 (F12) | 2026-11-22: scelta della macchina in `WorkSheet.svelte` | 2026-11-22: test della macchina proposta; prova reale da fare |
| R-REM-21 | Attivo, approvato il 2026-11-22 (F12) | 2026-11-22: `ProjectHistorySheet.svelte` con `list_sessions` su tutte le copie raggiungibili | Prova reale da fare |
| R-REM-22 | Attivo, approvato il 2026-11-22 (F12) | 2026-11-22: copie spente dall'ultimo stato; outbox `deferred_commands` nel relay (massimo 20 per macchina, annullabile da ogni dispositivo abbinato, svuotato alla revoca) | 2026-11-22: test del relay su rinvio, consegna in ordine, annullamento, tetto e revoca; prova con macchina spenta da fare |
| R-REM-23 | Attivo, approvato il 2026-11-22 (F12) | 2026-11-22: `QuotaSheet.svelte` per macchina; striscia della macchina del ramo nella chat dei progetti condivisi | Prova reale da fare |
| R-REM-24 | Attivo, approvato il 2026-11-22 (F12) | 2026-11-22: rifiuto nel relay (`sockets.ts`) e in Studio (`commands.ts`, canale `phone`) | 2026-11-22: test del relay (nessuno dei cinque comandi arriva alla macchina) e di Studio (rifiuto sul canale del telefono, non su quello fra computer) |
| R-REM-25 | Attivo, approvato il 2026-11-23 (F31 di `multi-istanza.md`) | 2026-11-24: `remote_create_phone_code` e `remote_revoke_device`, relay `POST /v1/host/codes` e `DELETE /v1/host/devices/:id` autenticati dall'host | 2026-11-24: `relay/test/pairing.test.ts`; richiede il deploy del relay |
| R-REM-37 | Attivo, 2026-12-21 (S73, Q11) | QR per il punto della chat | Prova parziale S73 |
| R-REM-38 | Attivo, 2026-12-21 (S73, Q12–13) | Avvisi e decisioni sul dispositivo attivo | Prova parziale S73 |
| R-REM-39 | Attivo, 2026-12-21 (S73, Q14) | Cattura della finestra autorizzata | Prova parziale S73 |
| R-REM-26 | Attivo, approvato il 2026-12-19 (F13) | 2026-12-19: `src/lib/styles/studio.css` importato da `src/app.css` e da `relay/web/src/app.css`; in Remote restano solo le regole del telefono; `motion.ts` sulla curva `revealEase` di Studio | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667: nel CSS della PWA ci sono `--shadow-overlay` nuovo e `.composer-editable .chat-badge`; `npm run check`, `bun run check:web`, `bun test` (215) verdi |
| R-REM-27 | Attivo, segnalato e approvato il 2026-12-19 (F13) | 2026-12-19: conversazione con spazio della barra riservato e senza scorrimento orizzontale; richiamo che scorre solo la conversazione; contenitori a `overflow: clip`; anteprima mobile larga quanto la vista e invisibile da chiusa; foto senza `100vw` | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667: larghezza della conversazione e bordo della bolla identici dopo richiamo, risposta alla domanda e anteprima aperta e chiusa; scorrimento orizzontale 0. iPhone reale da provare |
| R-REM-28 | Attivo, approvato il 2026-12-19 (F13) | 2026-12-19: `ProjectRow.svelte` nome 17/600, stato 14, rami 15 | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667: nessuno scorrimento orizzontale |
| R-REM-29 | Attivo, approvato il 2026-12-19 (F13) | 2026-12-19: `Composer.svelte` (sagoma `.composer-shell` di Studio, anello al fuoco, Invio neutro, scambio Stop/Invio con ingresso `action-swap`) | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667: al lavoro e campo vuoto solo Stop; scrivendo solo Invio; invio durante il lavoro = `follow_up`; fermo solo Invio |
| R-REM-30 | Attivo, approvato il 2026-12-19 (F13) | 2026-12-19: 44 px per «+», Invio, Stop, chip, modalità d'invio, riga dei passaggi, «in fondo», richiamo, opzioni della domanda, chiudi dei pannelli e pulsanti delle Impostazioni | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667; misure lette dal CSS compilato |
| R-REM-31 | Attivo, approvato il 2026-12-19 (F13) | 2026-12-19: classi `.remote-backdrop`, `.remote-sheet`, `.remote-grip` in `relay/web/src/app.css` per menu, rami, macchine, quote, storico e lavori; progetto, impostazioni e codice con gli stessi valori; ruolo e modello come pannello sotto i 480 px | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667: ruolo e modello dal basso, a tutta larghezza, raggio 16, velo e maniglia |
| R-REM-32 | Attivo, approvato il 2026-12-19 (F13) | 2026-12-19: `ConfigChips.svelte` (ruolo 7–10 ch, modello che riempie il resto) e `Composer.svelte` (modalità su riga propria sotto i 420 px del composer) | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667: a 320 px con gli strumenti aperti nulla supera il bordo |
| R-REM-33 | Attivo, approvato il 2026-12-19 (F13) | 2026-12-19: riga di stato nel composer con «N subagenti ›», che apre i passaggi più recenti | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667: «Analizzo il protocollo del relay… · 2 subagenti» visibile solo mentre si scrive |
| R-REM-34 | Attivo, approvato il 2026-12-19 (F13) | 2026-12-19: bolla senza ombra, scheda domanda a 16 px, colori letterali sostituiti dai valori condivisi, spinner neutri, testo d'accento in `--brand-ink` | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667; ricerca dei colori letterali nei componenti della PWA: restano solo la tela delle pagine HTML (`Canvas`) |
| R-REM-35 | Attivo, approvato il 2026-12-19 (F14) | 2026-12-19: `WorkSheet.svelte` e `work.svelte.ts` («Metti in coda» con un tocco, freccia per programmare, progetto sempre chiesto, «Annulla» che toglie il lavoro e riapre il pannello) | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667: `create_task` manuale, `delete_task` dopo «Annulla» con testo e progetto ripristinati, `create_task` al reset dalla freccia |
| R-REM-36 | Attivo, approvato il 2026-12-19 (F14) | 2026-12-19: `ComposerAddMenu.svelte` («+» con Allega e Salva come lavoro), pressione lunga su Invio, vista «Salva come lavoro» in `WorkSheet.svelte` | 2026-12-19, PWA reale compilata con relay locale e macchina finta (`ricerca/remote-qa`), WebKit senza interfaccia a 390×844, 375×667 e 320×667: `create_task` con ruolo, modello e thinking del composer, bozza svuotata, `delete_task` e bozza ripristinata dopo «Annulla», nessun `send_prompt` |
| R-REM-40 | Attivo, richiesto il 2026-12-29 (F15) | 2026-12-29: `resolveLanes` in `src/lib/remote/projection.ts` scarta le corsie `archived` e `closed` | 2026-12-29: test in `test/remote-projection.test.ts`; elenco sul telefono da vedere dopo l'aggiornamento di Studio su ogni computer |

«Solo anteprima» significa che il comportamento è stato esercitato nel prototipo con dati simulati (vedi «Prove sull'anteprima»), non nell'app reale. «Codice scritto» significa che l'implementazione esiste ma, per scelta dell'utente del 2026-11-01 («non fare test»), non sono stati scritti test nuovi né fatte prove nel browser o sul telefono. Per la Nightly del 2026-11-02 sono passati i controlli di pubblicazione (`npm run check`, `npm test`, `npm run check:commands`, `cargo test`; in `relay/` `bun run check`, `bun run check:web`, `bun test`, `bun run build:web`): provano che il codice compila e non rompe le suite esistenti, non gli scenari di accettazione. Quegli scenari, insieme a ricarica della PWA, animazioni, barra di stato e scorrimento della chat, sono stati confermati dall'utente il 2026-11-09 sull'app («ho provato tutto funziona»).

### Prove sull'anteprima (2026-11-01)

Browser Chromium senza interfaccia, viewport 390×844 salvo dove indicato, file `proto/studio-remote-b-espandibile.html`, nessun errore JavaScript nei giri finali:

- area di lettura della chat 733 px (circa 29 righe di testo) a 390×844, 556 px a 375×667, nessuno scorrimento orizzontale a 320 px;
- apertura diretta del ramo con richiesta e risposta; scelta di un ramo; bozza e stato dell'anteprima conservati; messaggio in coda; storico in sola lettura; chiusura simulata del ramo con esito e «Vai a Principale»; affiancamento chat/anteprima a 1280 px;
- Nuovo lavoro: progetto e worktree 175/175 px a 390 px e 140/140 px a 320 px; spiegazione della destinazione per Principale libera e occupata; messa in coda con programmazione; avvio in nuovo worktree;
- ruolo `plan`, modello GPT-5, ragionamento Extra High (5 barre), ricerca «gem»; aggiornamento dei chip in Nuovo lavoro e in chat;
- quote: striscia con i soli provider in uso, foglio con tutti i provider e «Non in uso»;
- coda: modifica di testo, direttive, ruolo e immagini con salvataggio; programmazione alle 18:00; spostamento in cima; eliminazione con conferma; avvio con conferma degli agenti attivi e dei file locali; uscita del lavoro dalla coda.

### Mappa dell'implementazione

Contratto in `relay/src/protocol.ts` (funzioni `task_options`, `dispatch_confirm`, `quota_refresh`; comandi `new_session` e `create_lane` rimossi) e `src-tauri/src/remote/protocol.rs`.

| ID | Studio (macchina) | PWA (`relay/web/src/`) |
|---|---|---|
| R-REM-01 | — | `machine.svelte.ts`, `components/HomeView.svelte`, `components/MachinesSheet.svelte`, `projectHelpers.ts` (`getOtherMachinePendingRequests`) |
| R-REM-02 | `src/lib/remote/projection.svelte.ts` (ordine di `projectOrder.list`) | `projectHelpers.ts` (`sortProjects`, `getProjectMeta`), `components/ProjectRow.svelte` |
| R-REM-03 | `projection.ts` (corsie Lab) | `projectHelpers.ts` (`decideProjectOpenTarget`), `components/ProjectRow.svelte` |
| R-REM-04 | — | `components/chat/ChatView.svelte` (intestazione, menu ⋯), `navigation.svelte.ts`, `App.svelte` |
| R-REM-05 | `src/lib/remote/completion.svelte.ts` (subagenti e job) | `chat/ChatView.svelte` (richiamo e avviso), `chat/Transcript.svelte`, `chat/ToolGroup.svelte` |
| R-REM-06 | — | `chat/Composer.svelte`, `work/ConfigChips.svelte` |
| R-REM-07 | — | `preview.svelte.ts`, `chat/PreviewSurface.svelte`, `navigation.svelte.ts` |
| R-REM-08 | `+page.svelte` (`refreshQuota`), `projection.ts` (account) | `components/QuotaStrip.svelte`, `components/QuotaSheet.svelte`, `projectHelpers.ts` (`providerDisplayName`) |
| R-REM-09 | `src/lib/remote/taskCommands.ts` (opzioni e immagini), `laneConfigCommands.ts` (direttive), `commands.ts` (`create_task.start`), `+page.svelte` (`handleRunTask` con `destination`) | `work.svelte.ts`, `work.ts`, `components/work/WorkSheet.svelte` |
| R-REM-10 | `src/lib/lanes/dispatchConfirmations.svelte.ts`, `+page.svelte` (`respondDispatch`, dialoghi), `projection.ts` | `work.svelte.ts` (`syncConfirmation`, `respond`), `work/WorkSheet.svelte` |
| R-REM-11 | `projection.ts` (campi del task) | `components/work/QueueList.svelte`, `components/ProjectRow.svelte` |
| R-REM-12 | `taskCommands.ts` (`getRemoteTask`, `updateRemoteTask`), `commands.ts` | `work.svelte.ts` (`openTask`, `save`, `applySchedule`, `move`, `remove`), `work/WorkSheet.svelte` |
| R-REM-13 | `projection.ts` (`RemoteProject.path`) | `chat/ChatView.svelte` (ultimo stato visto, «Vai a Principale», «Riapri») |
| R-REM-14 | — | `App.svelte`, `chat/ChatView.svelte`, `chat/PreviewSurface.svelte` |
| R-REM-15 | — | `components/ProjectHistorySheet.svelte`, `chat/HistoryChatView.svelte`, `navigation.svelte.ts` |
| R-REM-16 | — | `notificationRouting.ts`, `components/MachinesSheet.svelte`, `i18n.ts` |

Componenti rimossi con il cutover: `Dashboard`, `Header`, `HostSection`, `ProjectCard`, `QuotaCard`, `TaskRow`, `TaskDetailModal`, `NewTaskModal`, la cartella `components/inbox/`, `chat/ComposerTray`, `chat/ComposerStatusLine`, `fleet.ts`, `projectSort.ts`; lato Studio `src/lib/remote/worktreeCommands.ts` e `newRemoteSession`.

## Cutover dalla Remote attuale

Le funzioni non elencate come rimosse restano, spostate dove indicato. Le rimozioni sono state confermate dall'utente con domanda dedicata il 2026-11-01 (F11).

| Funzione attuale | Componenti attuali | Esito | Destinazione / motivo |
|---|---|---|---|
| Abbinamento con codice o token | `PairingView` | Mantenuto | Invariato |
| Impostazioni: dispositivi, codici, notifiche, lingua, disconnessione | `SettingsSheet`, `CodeModal`, `PushNotificationToggle` | Spostato | Accesso dal foglio Macchine della pagina iniziale (R-REM-16) |
| Notifiche push e apertura dalla notifica | `notificationRouting.ts` | Mantenuto, adattato | La notifica apre progetto e ramo nella nuova navigazione (R-REM-16) |
| Avviso offline e riconnessione | `OfflineBanner`, `backoff.ts` | Mantenuto | Invariato |
| Lingue IT/EN, tema di Studio, correzioni viewport iOS | `i18n.ts`, `theme.ts`, `viewport.ts` | Mantenuto | Tutti i nuovi testi in entrambe le lingue |
| Chat dal vivo, ragionamento, strumenti, diff, allegati, comandi `/`, Stop, invio in coda o reindirizzamento | `ChatView`, `Transcript`, `ToolGroup`, `AssistantText`, `Composer`, `SuggestTray`, `AttachButton` | Mantenuto, adattato | Nuova cornice della chat (R-REM-04…R-REM-06) |
| Ruolo, modello, ragionamento | `Composer` con `RoleMenu`, `ModelPickerList`, `ReasoningSlider`, `ThinkingMeter` | Mantenuto | Riusato in chat e in Nuovo lavoro (R-REM-06, R-REM-09) |
| Domande, conferme e quote esaurite | `AttentionCard` | Mantenuto | Nella chat, con richiamo «Domanda in attesa» (R-REM-05) |
| Contesto e compattazione | `ContextControl`, `CompactionRow` | Spostato | Menu `⋯` della chat; la riga di compattazione resta nel transcript (R-REM-04) |
| Anteprime di diagrammi, SVG e prototipi | `ArtifactCard`, `PreviewSurface`, `preview.svelte.ts` | Mantenuto, adattato | Schermo intero con ‹ sul telefono, affiancata su schermo largo (R-REM-07) |
| Storico in sola lettura | `HistoryChatView` | Spostato | Dentro il progetto: espansione e menu `⋯` (R-REM-15) |
| Coda: elenco, modifica, nuovo task | `TaskRow`, `TaskDetailModal`, `NewTaskModal` | Sostituito | Coda nel progetto e pannello Nuovo lavoro / Lavoro in coda (R-REM-11, R-REM-12) |
| Nuova chat su progetto con destinazione | `NewChatModal` | Sostituito | Nuovo lavoro con regole di avvio di Studio (R-REM-09) |
| Quote | `QuotaCard`, `HostSection` | Spostato | Striscia e foglio quote (R-REM-08) |
| Apri o crea progetto | `ProjectSheet` | Spostato | Foglio Macchine (R-REM-16) |
| Corsie Lab nell'elenco della macchina | `ProjectCard` | Spostato | Rami del progetto nell'espansione (R-REM-03) |
| **Inbox unificata** multi-macchina con raggruppamenti e filtro | `InboxView`, `SessionRow`, `MiniMachine` | **Rimosso** (F11) | Sostituita da elenco progetti di una macchina alla volta (R-REM-01, R-REM-02) |
| **Schede Inbox / Cronologia / Macchine** | `Dashboard` | **Rimosso** (F11) | Una sola pagina iniziale |
| **Cronologia globale** | `HistoryView` come scheda | **Rimosso** (F11) | Storico per progetto (R-REM-15) |
| **Riepilogo flotta su schermo largo** | `FleetOverview` | **Rimosso** (F11) | Stato vuoto «Scegli un progetto»; quote nella striscia |
| **Approva/Rifiuta dalla riga** | `SessionRow` | **Rimosso** (F11) | Risposta nella chat; con una richiesta il progetto apre la chat del ramo |
| **Dettagli operativi** (avanzamento, subagenti, job, coda) | `OperationalDetails` | **Rimosso** (F11) | Subagenti e job nella riga compressa dei passaggi (R-REM-05); coda nel progetto (R-REM-11) |
| **«Continua corsia» e «Nuova chat su Principale»** in Nuova chat | `NewChatModal` | **Rimosso** (F11) | Continuare = scrivere nella chat del progetto (R-REM-09) |
| **Vista Macchine** con schede progetto | `HostSection`, `ProjectCard`, `QuotaCard` | **Rimosso** (F11) | Contenuti ridistribuiti come indicato sopra |
| **Nuova sessione nel ramo** | `ComposerTray` | **Rimosso** (F11) | Nessuna sostituzione |

## R-REM-01 — Una macchina alla volta

**Fonti:** F1, F3.
**Stato:** sostituito il 2026-11-22 da R-REM-17 (F12): il selettore della macchina sparisce e l'elenco è unico. Testo originale conservato qui sotto.

La pagina iniziale mostra una sola macchina, scelta da un selettore. Se un'altra macchina ha richieste in attesa, un'indicazione accanto al selettore lo dice («● 1 richiesta su Studio Windows») e porta al foglio Macchine; la vista non cambia da sola. Il foglio Macchine elenca le macchine con progetti aperti e richieste, e contiene anche apertura/creazione di progetti e impostazioni (R-REM-16). Anteprima: `homeHTML`, azione `machines`.

**Accettazione:** con due macchine abbinate e una richiesta sulla seconda, la prima resta visibile e l'indicazione porta a scegliere la seconda; la scelta mostra solo i suoi progetti.
**Errore da evitare:** mescolare progetti di più macchine nello stesso elenco.

## R-REM-02 — Elenco dei progetti aperti, uno per riga

**Fonti:** F2, F3, F7.

L'elenco contiene solo i progetti aperti in Studio sulla macchina scelta, ciascuno una sola volta indipendentemente da rami e sessioni. Ordine: prima i progetti con una richiesta, poi quelli al lavoro, poi quelli fermi; dentro ogni gruppo l'ordine dei progetti di Studio. Ogni riga mostra pallino di stato, nome e una riga «stato · contesto», con il ramo della richiesta quando i rami sono più d'uno, «N rami al lavoro», «N in coda» e le percentuali dei provider usati dai rami attivi. Le sessioni storiche non compaiono mai come righe. Anteprima: `rowHTML`, `projectMeta`, `ordered`.

**Accettazione:** un progetto con due rami al lavoro e una domanda occupa una sola riga in cima; un progetto fermo con due lavori in coda mostra «2 in coda».
**Errore da evitare:** righe duplicate per sessioni o rami dello stesso progetto.

## R-REM-03 — Apertura del progetto ed espansione

**Fonti:** F2, F3, F5, F10.

Toccando un progetto:
1. con una sola richiesta si apre la chat del ramo interessato, il cui nome è visibile nell'intestazione;
2. con un solo ramo e coda vuota si apre la sua chat;
3. altrimenti il progetto si espande nell'elenco, sotto la riga: rami con stato e sintesi, coda (R-REM-11), azioni «Nuovo lavoro» e «Storico». Un secondo tocco richiude.

I rami comprendono Principale, i worktree e le corsie Lab. Anteprima: `openProject`, `expandHTML`, `branchListHTML`.

**Accettazione:** i tre casi su progetti distinti; con due richieste in due rami l'espansione mostra entrambi e nessuno si apre automaticamente.

## R-REM-04 — Chat mobile first

**Fonti:** F3, F4, F5.

Sul telefono la chat copre l'elenco; la × in alto a sinistra la chiude e riporta l'elenco con l'espansione com'era. L'intestazione occupa una sola riga: ×, nome del progetto con il ramo sotto (tocco: selettore dei rami se più d'uno), `⋯`. Il menu `⋯` contiene Nuovo lavoro, Cambia ramo, Storico delle sessioni, Quote di utilizzo, Contesto e compattazione. Nessuna etichetta fissa aggiuntiva tra intestazione e composer.

**Accettazione:** a 390×844 l'area del transcript è almeno 700 px; a 375×667 almeno 520 px; nessuno scorrimento orizzontale a 320 px. Con la tastiera aperta il composer resta visibile sopra la tastiera su iPhone (verifica sul dispositivo).
**Errore da evitare:** intestazione su due righe, stato/modello/macchina fissi sopra il composer, sopratitoli.

## R-REM-05 — Contenuto della conversazione

**Fonti:** F3, F4, F11.

Le risposte dell'agente si leggono per intero come testo; i messaggi dell'utente in un fumetto. Strumenti, ragionamento e passaggi sono raccolti in una riga richiudibile («N passaggi»), che riporta anche subagenti e job in background quando presenti («· 2 subagenti al lavoro») e ne mostra il dettaglio quando si apre. Domande e conferme dell'agente compaiono nella chat; se sono fuori vista, un richiamo galleggiante «↑/↓ Domanda in attesa» le raggiunge. Una richiesta da un altro progetto appare come avviso sovrapposto con «Apri» e ×, senza cambiare vista né perdere la bozza. Anteprima: `transcriptHTML`, `watchAsk`, `noticeHTML`.

**Accettazione:** con un subagente attivo la riga dei passaggi lo indica; con la domanda fuori vista il richiamo la porta in vista; l'arrivo di una richiesta altrove non sposta lo scorrimento né la bozza.

## R-REM-06 — Composer compatto

**Fonti:** F3, F4, F9.

A riposo il composer occupa una riga: allegati, campo di testo, invio. Al tocco del campo compaiono il chip ruolo (pallino colorato e `id`, apre `RoleMenu`), il chip modello (logo del provider, nome e `ThinkingMeter` senza testo, apre il pannello mobile di Remote con `ModelPickerList`, `ReasoningSlider` e ricerca in basso) e, se l'agente lavora, «In coda | Reindirizza» con In coda predefinito. Il segnaposto dice se il messaggio parte a fine turno. Restano comandi `/`, allegati e Stop. Anteprima: `composerHTML`, `roleChip`, `modelChip`, `roleSheetHTML`, `modelSheetHTML`.

**Accettazione:** a riposo il composer è alto al massimo 64 px; il cambio di ruolo, modello e ragionamento si riflette sui chip e sulla corsia; un messaggio inviato durante il lavoro risulta «In coda».
**Errore da evitare:** un secondo selettore di modello diverso da quello di Remote/Studio.

## R-REM-07 — Anteprime generate

**Fonti:** F3, F5.

Gli artefatti generati compaiono in chat come scheda. Sul telefono l'anteprima occupa lo schermo con ‹ per tornare alla chat; su schermo largo (≥ 1024 px) si affianca alla chat e può allargarsi. Bozza, scorrimento e stato dell'anteprima si conservano tornando indietro. Il ritorno indietro del sistema (gesto o tasto) chiude prima l'anteprima, poi la chat. Anteprima: `previewHTML`, `chatScreen`.

**Accettazione:** scegliere uno stato nell'anteprima, tornare alla chat, riaprire: stato e bozza intatti; a 1280 px chat e anteprima affiancate senza scorrimento orizzontale.

## R-REM-08 — Quote di utilizzo

**Fonti:** F7.

Sotto il selettore della macchina una striscia mostra, per ogni provider usato dai rami attivi, nome, percentuale e finestra più consumata con una barra; senza provider in uso mostra «Nessun provider in uso · Quote». Il tocco apre il foglio con tutti i provider configurati, come il popover di Studio: account, finestre con barra, percentuale e azzeramento, progetti che li usano o «Non in uso», pulsante Aggiorna. Le righe dei progetti attivi riportano la percentuale dei loro provider. Le soglie colore sono quelle di Studio. Anteprima: `quotaHeader`, `quotaDetailHTML`, `providersInUse`.

**Accettazione:** con Claude e ChatGPT in uso e Gemini configurato ma inattivo, la striscia mostra due provider e il foglio tre, Gemini come «Non in uso».

## R-REM-09 — Nuovo lavoro

**Fonti:** F1, F6, F8, F9.

Il pannello parte dal testo. Sotto: barra con allegati immagine e «Direttive · N»; prima riga «Progetto ▾» e «Nuovo worktree» al 50% ciascuno; seconda riga a tutta larghezza con chip ruolo e chip modello (R-REM-06). Una riga spiega la destinazione: «Avvia ora parte in Principale», «Principale è al lavoro: Avvia ora apre un nuovo worktree», «Avvia ora apre un nuovo worktree». Azioni: «Metti in coda» (poi: quando lo avvio io, al reset della quota con orario stimato, a un orario) e «Avvia ora». Le regole sono quelle della coda di Studio (`src/lib/lanes/queueDispatch.ts`): Principale se libera, altrimenti un worktree creato apposta; mai dentro un ramo già aperto. Continuare una conversazione esistente si fa scrivendo nella sua chat. Accessibile dalla pagina iniziale, dall'espansione del progetto e dal menu della chat. Anteprima: `nwRender`, `nwStartsInBranch`, `nwLaunch`.

**Accettazione:** con Principale libera il lavoro parte in Principale; con Principale occupata o «Nuovo worktree» attivo parte in un worktree nuovo; «Metti in coda» al reset salva il lavoro con ruolo, modello, ragionamento, direttive e immagini scelti.
**Errore da evitare:** chiedere la conversazione di destinazione; ignorare ruolo/modello nei lavori in coda.

## R-REM-10 — Conferme di avvio dal telefono

**Fonti:** F10.

Quando l'avvio di un nuovo worktree richiede una conferma in Studio, Remote mostra la stessa domanda e invia la risposta:
- soglia degli agenti attivi: elenco dei rami attivi con modello, «Annulla» e «Avvia comunque»;
- file locali non versionati da copiare nel worktree: elenco selezionabile, «Non copiare nulla» e «Copia e avvia»; la scelta viene ricordata per il progetto come in Studio.

Una conferma data su una superficie chiude la domanda sull'altra. Anteprima: `nwRender` viste `concurrency` e `consent`.

**Accettazione:** con quattro agenti attivi e file locali mai approvati, l'avvio in worktree da Remote mostra le due conferme in sequenza e completa l'avvio senza toccare il computer; annullando non viene creato alcun worktree.

## R-REM-11 — Coda dentro il progetto

**Fonti:** F10.

Nell'espansione del progetto la sezione «Coda · N» elenca i lavori in ordine. Ogni lavoro mostra titolo, «Prossimo» sul primo, ruolo, modello con ragionamento, programmazione, numero di direttive e di immagini. Un progetto a ramo unico con lavori in coda si espande invece di aprire la chat. Il tocco su un lavoro apre il pannello di modifica (R-REM-12). Anteprima: `taskRowHTML`, `expandHTML`.

**Accettazione:** su un progetto fermo con due lavori in coda il tocco espande il progetto e mostra la coda nell'ordine di Studio.

## R-REM-12 — Modifica, avvio, riordino ed eliminazione dei lavori in coda

**Fonti:** F10.

Il lavoro si modifica nello stesso pannello di Nuovo lavoro, intitolato «Lavoro in coda», con progetto fisso. Modificabili: testo completo, immagini, direttive, ruolo, modello, ragionamento. «Nuovo worktree» vale per l'avvio. Azioni «Salva» e «Avvia ora» (R-REM-09, R-REM-10). Il menu `⋯` del pannello offre Programmazione (con «Nessuna programmazione»), Sposta su, Sposta giù ed Elimina lavoro con conferma. Le impostazioni non gestite da Remote — prewalk, solo avvio manuale, contesto editor — restano invariate al salvataggio. Dopo l'avvio il lavoro esce dalla coda e si apre la chat del ramo, come in Studio. Anteprima: `nwRender` (`n.edit`, viste `menu`, `delete`, `queue`), azioni `taskSave`, `taskMove`, `taskDelete`.

**Accettazione:** su un lavoro con testo oltre 4.000 caratteri, prewalk attivo e due immagini: cambiare ruolo e una direttiva, salvare; in Studio testo integro, prewalk ancora attivo, immagini conservate.
**Errore da evitare:** troncare il testo o azzerare opzioni non mostrate.

## R-REM-13 — Chiusure di rami e progetti

**Fonti:** F3.

Se l'agente integra e chiude il ramo aperto, il ramo sparisce dall'elenco ma la chat resta leggibile con l'esito finale; al posto del composer «Ramo chiuso · sola lettura» e «Vai a Principale». Se il progetto viene chiuso in Studio, esce dall'elenco; la chat aperta resta visibile con «Progetto chiuso su Studio», invio disabilitato e «Riapri». Anteprima: `composerHTML` (rami `S.closed`, `p.closed`).

**Accettazione:** chiudere il ramo da Studio mentre la chat è aperta su Remote: esito leggibile e passaggio a Principale; chiudere il progetto: riga sparita, chat conservata, invio disabilitato.

## R-REM-14 — Schermi larghi

**Fonti:** F3, F5.

Da 1024 px l'elenco dei progetti resta a sinistra e la chat a destra; senza chat, «Scegli un progetto per aprire la conversazione». L'anteprima si affianca alla chat (R-REM-07). Anteprima: `view`, classi `b-layout`, `wide-split`.

**Accettazione:** a 1280 px elenco, chat e anteprima visibili insieme, nessuno scorrimento orizzontale.

## R-REM-15 — Storico per progetto

**Fonti:** F2, F11.

Lo storico delle sessioni di un progetto si apre da «Storico» nell'espansione o dal menu `⋯` della chat, in sola lettura, con ricerca e caricamento delle pagine precedenti, senza cambiare la sessione attiva. Anteprima: azione `history`.

**Accettazione:** aprire una sessione storica, scorrere indietro, tornare: la sessione attiva del ramo è invariata.

## R-REM-16 — Funzioni trasversali mantenute

**Fonti:** F11.

Restano: abbinamento; impostazioni (dispositivi, codici, notifiche push, lingua, disconnessione) dal foglio Macchine; apertura e creazione di progetti dal foglio Macchine; notifiche che aprono il progetto e il ramo interessati; avviso offline e riconnessione; testi IT/EN; tema di Studio chiaro o scuro; correzioni di viewport e aree sicure per iPhone; funzioni negoziate per macchina, per cui le macchine con Studio precedente mostrano solo i controlli che supportano.

**Accettazione:** una notifica di domanda apre la chat del ramo giusto; una macchina che non dichiara le nuove funzioni non mostra controlli che non può eseguire; tutti i testi nuovi hanno la traduzione inglese.

## R-REM-17 — Un elenco unico, un progetto una volta sola

**Fonti:** F12. Sostituisce R-REM-01; precisa R-REM-02, che resta valido per ordine e contenuto della riga.

La pagina iniziale mostra un solo elenco con i progetti aperti su tutte le macchine abbinate al relay, senza selettore della macchina. Le copie dello stesso progetto su macchine diverse occupano una riga sola, con la stessa regola del computer (R-MI-12): stesso `origin` GitHub (anche dopo una rinomina, R-MI-32), oppure stesso primo commit solo se l'utente ha confermato che sono lo stesso progetto (R-MI-44). Ogni macchina pubblica la chiave della propria copia (`RemoteProject.identity`); senza chiave la copia resta una riga a sé. La riga porta il glifo della macchina della barra di Studio (R-MI-19): una macchina, l'altra o tutte e due. Lo stato della riga unisce quello delle copie: basta una richiesta su una copia per mettere il progetto in cima. Il foglio Macchine resta, per stato delle macchine, apertura e creazione dei progetti e impostazioni (R-REM-16).

**Accettazione:** con lo stesso repository aperto sul Mac e sul PC e un progetto solo sul Mac, l'elenco ha due righe; la prima porta il glifo «su entrambe»; una domanda sulla copia del PC porta quella riga in cima.
**Errore da evitare:** una riga per macchina dello stesso progetto; fondere due copie senza origin non confermate.

## R-REM-18 — Apertura ed espansione di un progetto su più macchine

**Fonti:** F12, R-MI-24.

Toccando un progetto presente su più macchine valgono le regole di R-REM-03 sull'insieme delle copie: rami e richieste di tutte le copie contano insieme. La chat che si apre è quella della copia che aspetta una risposta; altrimenti quella della macchina usata per ultima (`RemoteProject.lastUsedAt`, F18). Nell'espansione i rami di tutte le copie stanno insieme, ognuno con il glifo della sua macchina; l'intestazione della chat dice su quale macchina gira il ramo.

**Accettazione:** con una domanda sulla copia del PC e l'ultima sessione usata sul Mac, il tocco apre la chat del PC; senza richieste apre il Mac; l'espansione mostra i rami di entrambe le macchine con il loro glifo.

## R-REM-19 — Coda unica con la macchina del lavoro

**Fonti:** F12, R-MI-13, F19 e F20 di multi-istanza.

La coda di un progetto condiviso è una sola: ogni lavoro compare una volta, anche se ogni macchina ne pubblica una copia (vince la voce con `updatedAt` più recente). Ogni lavoro mostra la sua macchina (`RemoteTask.machineId`) oppure «dove è acceso l'auto-avvio» quando non ne ha una, e la macchina si cambia nel pannello del lavoro. «Avvia» va alla macchina del lavoro; senza macchina, a quella con l'auto-avvio acceso; altrimenti alla macchina usata per ultima. Modifiche, spostamenti ed eliminazioni vanno a una copia raggiungibile, preferendo la macchina del lavoro: la replica della coda li porta alle altre. L'auto-avvio resta comandato solo dal computer.

**Accettazione:** un lavoro della coda replicata compare una volta; assegnarlo al PC dal telefono lo mostra col glifo del PC anche nel Task Editor del Mac; «Avvia» lo fa partire sul PC.
**Errore da evitare:** lo stesso lavoro due volte; un avvio sulla macchina sbagliata.

## R-REM-20 — Nuovo lavoro con la macchina

**Fonti:** F12, F18 di multi-istanza.

Su un progetto presente su più macchine, Nuovo lavoro propone la macchina usata per ultima e ne permette un'altra con una scelta compatta accanto a «nuovo worktree», nello spazio di R-REM-09. Su un progetto presente su una sola macchina la scelta non compare. Messo in coda, il lavoro porta la macchina scelta; avviato subito, parte su quella macchina.

**Accettazione:** su un progetto condiviso con ultima macchina il Mac, Nuovo lavoro propone il Mac; scegliendo il PC e avviando, la chat si apre sul PC.

## R-REM-21 — Storico unito

**Fonti:** F12, R-MI-12.

Lo storico di un progetto condiviso (R-REM-15) elenca insieme le sessioni di tutte le copie raggiungibili, in ordine di data, ognuna con il glifo della sua macchina; la ricerca vale su tutte. Una macchina spenta lo dice in testa all'elenco invece di far fallire lo storico.

**Accettazione:** con sessioni sul Mac e sul PC lo storico le mostra in un solo elenco con le due macchine; spegnendo il PC restano quelle del Mac con l'avviso.

## R-REM-22 — Macchina spenta

**Fonti:** F12, R-MI-15, F12 di multi-istanza (programmazione scaduta).

Le copie di una macchina spenta restano nell'elenco con l'ultimo stato noto al relay, segnate come non raggiungibili; le copie raggiungibili dello stesso progetto restano utilizzabili. Si possono ancora mettere lavori in coda: su un progetto condiviso il lavoro va a una copia raggiungibile con la macchina spenta come destinazione, e parte quando quella torna; su un progetto presente solo sulla macchina spenta il relay conserva il lavoro (`deferIfOffline`) e lo consegna al ritorno, e la PWA lo mostra «in attesa di <macchina>» con la possibilità di annullarlo. Una programmazione già scaduta alla consegna si salva in coda e non parte da sola.

**Accettazione:** con il PC spento: il progetto solo sul PC resta in elenco come non raggiungibile; un lavoro messo in coda lì compare «in attesa del PC» e arriva nella coda del PC alla riaccensione; un lavoro per il PC su un progetto condiviso finisce nella coda replicata con il glifo del PC.
**Errore da evitare:** progetti che spariscono; lavori persi; avvii doppi alla consegna.

**Correzioni del 2026-12-01 (T11-Q2, T11-Q3).** Il relay toglieva la riga del lavoro rinviato con qualunque `command_result`, anche d'errore: un progetto non ancora caricato all'avvio o una coda non scrivibile (Windows con il file occupato) facevano perdere il lavoro, che è la cosa che questo requisito vieta. Ora la riga sparisce solo con esito positivo o con un errore definitivo (`rejected`, `unsupported`); un errore transitorio libera la consegna e la ritenta con attesa crescente da 2 a 60 secondi, e un host che non manda alcun codice mantiene il comportamento precedente. Una consegna rimasta in volo non blocca più il lavoro per sempre: scade e viene ritentata senza perdere la riga, la pulizia avviene per socket anche quando viene sostituito, la chiusura della PWA libera la consegna, e lato macchina i comandi restano in buffer finché l'interfaccia non dichiara di essere in ascolto (`remote_frontend_ready`), così un avvio a freddo non perde l'evento. Prove: `relay/test/task-delivery.test.ts` (transitorio riconsegnato, definitivo con avviso, scadenza, socket sostituito, PWA chiusa), Rust «commands buffered until frontend ready». Resta da provare sul percorso reale con il PC spento e poi riacceso.

## R-REM-23 — Quote per macchina

**Fonti:** F12, R-REM-08.

Nella chat la striscia delle quote è quella della macchina su cui gira il ramo. Il foglio delle quote le divide per macchina, ciascuna con i suoi provider e i suoi account.

**Accettazione:** con account diversi sul Mac e sul PC, la chat di un ramo del PC mostra le quote del PC; il foglio mostra due sezioni.

## R-REM-24 — Comandi fra computer chiusi al telefono

**Fonti:** F12, R-MI-09.

I comandi che le istanze di Studio si scambiano sul collegamento fra computer (`PEER_ONLY_COMMANDS`: lettura e scrittura della coda replicata, azioni sulle corsie dell'altra macchina, chiusura del progetto, auto-avvio esclusivo) non sono accettati sul canale del telefono: li rifiuta il relay e, per difesa in profondità, anche Studio. Su quel canale non c'è il confinamento dei percorsi e degli ambiti che Rust applica fra computer.

**Accettazione:** un `write_queue` inviato al relay da un dispositivo abbinato torna rifiutato e non scrive nulla; lo stesso comando arrivato a Studio dal bridge del relay viene rifiutato.

## Verifiche mirate del 2026-12-13

R-REM-03/05/09/17–22 — WebKit, componenti reali a 320 px con dati di prova: una voce per il lavoro replicato, ramo offline disabilitato, ramo online apre la destinazione scelta e invio del testo al gestore. Superati `relay/web/test/{chat,connection,multiMachine,work}.test.ts` (sovrapposizione storico/diretta, timeout, coda e ritentativo) e `relay/test/{chat,multiMachine,task-delivery}.test.ts`. Non è una prova su telefono fisico abbinato.

## R-REM-25 — Codice del telefono generato dal desktop

**Fonti:** F31 del registro multi-istanza (2026-11-23). Precisa R-REM-16.

Da Impostazioni › Dispositivi › «Aggiungi dispositivo › Telefono» il computer già abbinato al relay genera il codice per un nuovo telefono, con indirizzo, conto alla rovescia e copia, come fa oggi la PWA. Il relay accetta la richiesta solo dalla credenziale di un host abbinato.

**Accettazione:** dal Mac si genera il codice, il telefono lo inserisce nella PWA e compare fra i dispositivi del Mac; un codice scaduto viene rifiutato.

### Correzioni del 2026-11-28 (review completa pre-1.11.0)

Piano approvato il 2026-11-28 (`docs/PLAN.md`, «Correzioni pre-1.11.0»). Prove: `cd relay && bun test` 178 passati; test scritti prima della correzione e falliti sul codice precedente.

| Voce | Requisito | Difetto | Correzione | Prova |
|---|---|---|---|---|
| RV-R1 | R-REM-22 | Lavori rinviati di un telefono revocato consegnati al ritorno della macchina | Revoca cancella i `deferred_commands`; consegna, riepilogo e quota filtrano i dispositivi revocati | `relay/test/multiMachine.test.ts` |
| RV-R2 | R-REM-22 | «Avvia ora» con macchina spenta: errore a schermo e avvio senza nessuno al ritorno | Il relay rifiuta `deferIfOffline` con `start`; la PWA mette in coda e mostra il rinvio | `relay/test/multiMachine.test.ts` |
| RV-R3, R4 | R-REM-25 | Codici del telefono di un host revocato ancora validi; README che negava il potere della credenziale host | Pulizia in `deleteHost` e filtro in `consumeDeviceCode`; README IT/EN corretto (D5) | `relay/test/multiMachine.test.ts` |
| RV-R6 | R-REM-17…23 | Scelta di una macchina non collegata all'altra: «machine unknown» | `HostState.linkPeerIds`; scelta solo fra macchine collegate | `relay/web/test/multiMachine.test.ts`, `test/remote-multimachine.test.ts` |
| RV-R7 | R-REM-22 | «Annulla» del lavoro rinviato senza esito | Attesa dell'esito con scadenza; consegna at-most-once documentata | `relay/test/multiMachine.test.ts` |
| S11-Q1 | R-REM-22, R-MI-15 | La consegna di un lavoro rinviato era “al massimo una volta” sulla sola scrittura del frame: un lavoro scaduto durante l’assenza veniva rifiutato e spariva, e una caduta dopo la scrittura poteva perderlo | Funzione negoziata `task_delivery`: identità di consegna stabile, macchina risponde solo dopo il salvataggio, riga dell’outbox tolta alla conferma; un `create_task` consegnato con orario passato nasce in coda con `schedule.missed`, visibile allo scheduler solo dopo la scrittura. Annullamento in volo e revoca non cancellano il lavoro | `relay/test/task-delivery.test.ts`, `test/remote-task-commands.test.ts`; PC spento reale da provare |
| S11-Q2 | R-REM-19, R-REM-20 | «Avvia ora» dopo aver cambiato macchina usava ancora l’assegnazione precedente; il telefono poteva scrivere `local` nella coda replicata | Avvio instradato sulla macchina del lavoro appena confermata, con assegnazione persistita prima della replica e ID assoluto in creazione e modifica; macchina assegnata spenta ⇒ stato esplicito, non avvio altrove | `relay/web/test/multiMachine.test.ts`, `test/remote-task-commands.test.ts`, `test/remote-multimachine.test.ts` |
| S11-L2 | R-MI-52, R-REM-22 | La revoca del telefono lasciava servibili le anteprime fino alla scadenza | Percorso unico di invalidazione (sessione, codici, push, lavori rinviati, anteprime, socket) per logout, revoca PWA e revoca dell’host; pubblicazione in volo dopo la revoca rifiutata | `relay/test/preview.test.ts`, `relay/test/task-delivery.test.ts`; revoca reale da Studio da provare |

## S73 — Dal desktop al telefono

**Fonte:** questionario Postazioni e Remote approvato il 2026-12-21, risposte 11–14. Scenari da provare, non verifiche concluse.

**Prova parziale S73, 2026-12-21.** Implementati R-REM-37–39. Superati `relay/test/s73.test.ts`, `relay/web/test/s73.test.ts` e `push.test.ts` (codice monouso, scadenza, scelta del destinatario e ritiro), `remote-commands.test.ts`, `remote::capture_permissions` e `capture::remote_capture_tests` (permessi, revoca durante la richiesta e limite dell'immagine). WebKit con IPC simulato: visualizzati QR e conto alla rovescia sul desktop. Da provare dopo la distribuzione del relay: scansione sul messaggio reale, push su schermo bloccato, risposta altrove, due telefoni e cattura nativa della sola finestra. Nessuna prova fisica conclusa.

- **R-REM-37 (Q11):** il QR monouso apre il messaggio esatto sul telefono già abbinato, con i suoi permessi attuali. Scade dopo due minuti. Non è il codice di abbinamento di R-REM-25. Provare telefono non abbinato o revocato, seconda scansione e codice scaduto: nessun accesso aggiuntivo.
- **R-REM-38 (Q12–13):** sul blocco schermo solo «Studio richiede una risposta». Riepilogo e azioni in Remote dopo lo sblocco. Preferire il dispositivo usato più di recente, senza posizione o sensori; dopo dieci minuti di inattività dei computer preferire il telefono raggiungibile. Senza conferma privilegiare la consegna anche a costo di un doppio avviso. Provare telefono offline e risposta già data sul Mac: ritirare l'avviso se possibile, altrimenti mostrare lo stato corrente; mai accettare una seconda decisione.
- **R-REM-39 (Q14):** abilitazione preventiva e revocabile sul desktop per singolo telefono abbinato. Su richiesta esplicita dal telefono sbloccato, senza ulteriore presenza al computer, acquisire solo la finestra di Studio. Mai l'intero schermo, mai periodicamente, nessun salvataggio sul relay. Provare due telefoni, uno solo abilitato, poi revoca e indisponibilità della cattura della singola finestra: negare la cattura senza ripiegare sullo schermo intero.

## Revisione grafica mobile del 2026-12-19 (F13)

**Fonte F13:** revisione della chat di Remote rispetto al restyling di Studio, anteprima locale `proto/remote-mobile-chat-review.html`. Il resto della proposta (contorno del composer, invio, badge, comandi touch, pannelli) è ancora in discussione e non è registrato qui.

### R-REM-26 — Valori grafici condivisi con Studio

**Citazione:** «Vun solo fare i valori grafici. Sì, quello sì, assolutamente. Cioè, così anche se facciamo modifiche qua su studio ce le ritroviamo uguali sul remote» (2026-12-19).

Remote prende colori, testo, raggi, ombre, durate e curve da un'unica fonte condivisa con Studio, al posto della copia in `relay/web/src/app.css`. Nella PWA restano solo i valori propri del telefono (aree sicure, misure touch, testo maggiorato con puntatore grossolano), dichiarati come aggiunte. Comprende le regole dei badge nel composer (CMP-069), oggi assenti nella PWA.

**Accettazione:** cambiare un valore condiviso in Studio (es. `--shadow-overlay`) cambia Remote alla build successiva senza modificare `relay/web`; un badge incollato nel composer di Remote ha la stessa misura del testo.
**Errore da evitare:** una seconda copia dei valori, anche generata, che può restare indietro.

### R-REM-27 — Larghezza stabile della chat

**Citazione:** «quando rispondo tipo alla domanda o apro l'anteprima e torno indietro, il layout si allarga leggermente [...] forse sembra che non tiene in considerazione la scroll bar [...] lo fa anche sul Reale. Ed è da sistemare» (2026-12-19).

Rispondere a una domanda, aprire e chiudere un'anteprima, il richiamo «Domanda in attesa» e la comparsa o scomparsa della scrollbar non cambiano la larghezza della chat né la spostano in orizzontale. Lo spazio della scrollbar è riservato dove la scrollbar è nativa; lo scorrimento verso una scheda riguarda solo la conversazione.

Causa trovata nell'anteprima: la conversazione nascosta con `display: none` e poi mostrata viene impaginata da WebKit senza lo spazio della scrollbar. Punti da verificare nella PWA: `Transcript.svelte` (`.scroll-area` senza spazio riservato e senza blocco orizzontale), `ChatView.svelte` (`scrollIntoView` del richiamo, che scorre anche i contenitori a overflow nascosto), `PreviewSurface.svelte` (anteprima mobile larga `100vw`, montata anche da chiusa e spostata a destra).

**Accettazione:** a 390×844 e a 320×667, su iPhone e in un browser desktop con scrollbar sempre visibili, la larghezza del contenuto resta identica dopo risposta, anteprima aperta e chiusa e richiamo; lo scorrimento orizzontale della pagina resta 0.

### R-REM-28 — Nomi dei progetti a 17 px

**Citazione:** «In nome dei progetti a 17 pixel. Boh, ti dico, ci sta, va bene» (2026-12-19).

Nell'elenco dei progetti il nome è 17 px con peso 600 e la riga di stato 14 px, come nell'anteprima B del Gate R48. I rami nell'espansione restano un gradino sotto (15 px).

**Accettazione:** a 320 px nome e stato restano su una riga ciascuno con ellissi, senza scorrimento orizzontale.

### Scelte del modulo del 2026-12-19

Modulo della stessa sessione, proposte preselezionate tutte confermate. Prossimo passo scelto: «Aggiornare prima l'anteprima con queste scelte e rivederla»; la PWA non va toccata prima della revisione.

**R-REM-29 — Composer come Studio, un solo pulsante d'azione.** Contorno a 16 px con ombra di aggancio e anello d'accento al fuoco; Invio neutro (colore del testo). Nota dell'utente: «il pulsante di stop c'è solo se l'agente sta lavorando e io non sto scrivendo nulla. Il pulsante di invio compare se l'agente è fermo o se sto scrivendo qualcosa». Mai Stop e Invio insieme, mai un Invio disabilitato accanto a Stop; il passaggio fra i due è animato e immediato a movimento ridotto. Precisa R-REM-06 («Restano [...] Stop»).
**Accettazione:** agente al lavoro e campo vuoto: solo Stop; si scrive una lettera: solo Invio, in coda o reindirizzato secondo la scelta; si cancella il testo: torna Stop. Agente fermo: solo Invio.
**Da chiarire nella revisione:** con una bozza scritta, Stop non è raggiungibile finché il campo non torna vuoto.

**R-REM-30 — Misure touch.** Almeno 44 px per allegati, Invio, Stop, chip di ruolo e modello, «In coda | Reindirizza», riga dei passaggi, opzioni della domanda e pulsanti delle Impostazioni.

**R-REM-31 — Una sola famiglia di pannelli.** Tutti i pannelli dal basso (menu, rami, ruolo, modello, macchine, quote, nuovo lavoro, progetto, impostazioni) hanno fondo sovrapposto, raggio 16 in alto, bordo marcato e maniglia.

**R-REM-32 — Strumenti a 320 px.** Ruolo e modello hanno larghezza fissa e non spostano i controlli vicini (CMP-067 sul telefono); sotto 360 px «In coda | Reindirizza» va su una riga sua a tutta larghezza. Nessuno scorrimento orizzontale a 320 px con gli strumenti aperti.

**R-REM-33 — Stato dell'agente al fuoco.** Mentre si scrive, la riga degli strumenti mostra lo stato del turno troncato e «N subagenti ›»; a riposo lo stato resta nel transcript. Adatta CMP-070 senza violare R-REM-04.

**R-REM-34 — Messaggi.** Bolla dell'utente senza ombra, scheda della domanda a raggio 16, nessun colore scritto a mano (Stop, sfondi `rgba`, colori dei tipi di anteprima): solo valori condivisi (R-REM-26).

### Salvataggio rapido in coda (F14, 2026-12-19)

**Fonte F14:** «Da remote, voglio un modo rapido per salvare un qualcosa in coda. Come possiamo farlo?»; nel modulo della stessa sessione scelte le vie A e B, progetto sempre chiesto, ruolo e modello del composer, prima l'anteprima. Non scelte: C (da una selezione nei messaggi), D (Comandi Rapidi di iOS con accesso dedicato al relay), E (foglio di condivisione e scorciatoie Android).

**R-REM-35 — «Metti in coda» con un tocco.** Precisa R-REM-09. In Nuovo lavoro «Metti in coda» salva subito con «quando lo avvio io»; la programmazione (reset della quota, orario) sta nella freccia accanto. Il progetto si sceglie sempre: senza progetto, «Metti in coda» apre l'elenco dei progetti e il tocco su un progetto salva. Ruolo e modello sono quelli del progetto. Dopo il salvataggio «Salvato nella coda di X · Annulla».
**Accettazione:** testo, «Metti in coda», tocco sul progetto: il lavoro è nella coda in tre tocchi oltre al testo; «Annulla» lo toglie e riapre la bozza.

**R-REM-36 — «Salva come lavoro» dal composer.** Nella chat il testo scritto si salva come lavoro senza inviarlo, dal menu «+» oppure tenendo premuto Invio. Si sceglie sempre il progetto, con quello della chat per primo; un tocco salva con «quando lo avvio io». Il lavoro porta ruolo, modello, thinking e immagini del composer. La bozza si svuota; «Annulla» toglie il lavoro e la ripristina. L'etichetta non usa «In coda», che nel composer indica il messaggio a fine turno.
**Accettazione:** con testo e una foto nel composer, «+» → «Salva come lavoro» → progetto: la coda ha un lavoro con lo stesso testo, la foto e la configurazione del composer; nella chat non parte nessun messaggio.

**Precisazione di R-REM-04 (2026-12-19).** I limiti di 700 px a 390×844 e 520 px a 375×667 valgono sul viewport CSS senza aree sicure. Nell'app installata si misura l'area utile, aree sicure escluse, meno intestazione e composer.

**Correzione di R-REM-04 e R-REM-29 (2026-12-19, screenshot «20.26.18»).** «Sul telefono, il composer deve stare a pill […] il border radius del composer deve allinearsi con il raggio del cerchio del pulsante di invio». Sul telefono la riga di scrittura ha estremità concentriche a Invio e Stop; allegati e strumenti sono fuori dalla pillola. Con la tastiera aperta il campo e i comandi restano sopra il suo bordo; il notch non crea un secondo margine se la vista è già scesa. Nei progetti condivisi il nome della macchina resta accanto al ramo mentre si scrive; Quote resta nel menu. Il contorno a 16 px resta valido su schermi larghi.

**Verifica (2026-12-19):** PWA compilata, relay locale con `ricerca/remote-qa` e due macchine collegate di prova, WebKit con viewport visivo e inset superiore simulati. A 390 e 320 px il footer e gli strumenti restano dentro il bordo visibile durante scrittura, apertura e chiusura della tastiera; la bozza lunga scorre nel campo. Nel progetto condiviso macchina e ramo sono sulla stessa riga durante la scrittura, Quote rimane nel menu. A riposo il transcript misura 726 px a 390×844 e 549 px a 375×667. Raggio 27 px sul telefono (22 del pulsante più 5 di margine e bordo); desktop 16 px. Correzione non ancora verificata su iPhone fisico.

**Precisazione attiva del 2027-01-01 (R-REM-04/05/29, GRA-026).** Utente: «Voglio che su remote sia uguale» e «il caret è posizionato fuori dalla textbox più in alto quando compare la tastiera». La tabella usa il menu di Studio senza ricerca permanente. Aprendo la tastiera su una bozza lunga deve restare visibile la riga del cursore, anche modificando il centro del messaggio.

**Verifica parziale 2027-01-01.** WebKit con Vite, `AssistantText` e `Composer` di Remote: confronto senza barra, ricerca dal menu per «Memoria» con una riga risultante. A 320 e 390 px con tastiera simulata, cursore dentro il campo sia a metà sia a fine bozza, anche dopo la chiusura. Non verificati il relay installato e la tastiera fisica di un iPhone.

## Revisione della schermata principale (F15, 2026-12-29)

**Fonte F15:** «questo elenco mi è inutile e da solo confusione quando voglio far partire una nuova chat sul progetto studio che è in multi-istanza». Fra tre alternative in Studio Design («Remote · schermata principale», V1) scelta la A, «Solo ciò che conta». Priorità dell'utente: «1. ho un qualcosa da far partire per cui faccio nuova chat sulla macchina; 2. voglio vedere i rami al lavoro a che punto sono». Chiede anche di «vedere studio design e le anteprime che prepara; vedere e gestire la coda di task di un progetto»; la struttura attuale non è un vincolo. Il resto della revisione è in discussione e non è registrato come requisito.

**R-REM-40 — Solo i rami aperti in Studio.** Precisa R-REM-03 e R-REM-18. Citazione: «qua dovrebbe comunque farmi vedere solo i rami attualmente aperti su studio». I rami archiviati o chiusi su una macchina non arrivano al telefono.
**Accettazione:** con sei rami archiviati sul PC e le sole Principali aperte, l'espansione mostra le due Principali. Chiudendo un ramo mentre la sua chat è aperta sul telefono, la chat passa a «Ramo chiuso · sola lettura».

### F16 — Remote rifatto, V3 (2026-12-29)

«implementa pure, approvato v3»; «molte volte mi fa vedere due volte l'ultima riga scritta dall'agente mentre è al lavoro invece che vedere i tool, i passaggi come vengono visti su studio normale». Requisiti attivi, approvati nella specifica `remote-schermata-principale` V3. La verifica è distinta dall'approvazione.

| ID precedenti | Passaggio | ID e scenario |
|---|---|---|
| 03, 18, 40 | Mantenuti in Progetti | R-REM-41: un ramo al lavoro apre il progetto una volta; quelli fermi sono raccolti. Nuova chat è la prima voce e l'unica azione fissa in fondo. |
| 09, 20, 35 | Spostati in Nuova chat | R-REM-42: scrivo senza progetto, lo scelgo e invio di nuovo; ritrovo le bozze separate. |
| 05, 06, 29 | Mantenuti, domanda spostata sopra il campo | R-REM-43: rispondo a tre domande una alla volta, anche a parole, senza perdere la bozza. Stop solo a campo vuoto. |
| 05, 34 | Mantenuti in chat | R-REM-44: durante il turno vedo una sola volta il testo e gli ultimi cinque passaggi, con intento e durata; apro i precedenti e i dettagli. |
| 07 | Mantenuto, accesso anche da Design | R-REM-45: apro una tavola dalla chat, provo le opzioni, scelgo, commento o approvo e ritrovo il messaggio nella chat di origine. |
| 11, 12, 19 | Spostati nella Coda del progetto | R-REM-46: riordino per trascinamento, annullo una cancellazione, programmo e avvio. |
| 15, 21 | Mantenuti nello Storico | R-REM-47: la lettura non cambia sessione; la ripresa esplicita usa la Principale libera o un nuovo worktree. |

**R-REM-48 — Tema del sistema (2026-12-30).** Attivo. Fonte: «Studio remote possiamo far seguire il tema di sistema invece che sempre scuro?». L'aspetto predefinito è «Sistema» e segue chiaro e scuro del telefono mentre l'app è aperta; «Chiaro», «Scuro» e «Studio» restano scelte esplicite. Le tinte sono quelle di Studio. Sostituisce «tema di Studio» come predefinito. Scenario: telefono chiaro e Studio scuro, Remote è chiaro; passando il telefono a scuro cambia senza riaprirla.

**Verifica R-REM-48, 2026-12-30.** PWA di produzione in Chrome a 320 px, relay locale e macchina simulata con Studio scuro: chiara col sistema chiaro, scura al cambio senza ricaricare, di nuovo chiara riaprendola; «Studio» torna scura. `relay/web/test/appearance.test.ts`. Da provare sul telefono reale.

**Verifica del 2026-12-29.** PWA di produzione in Chrome, relay locale con macchina simulata, non un collegamento a Studio desktop. Prove visive locali in `ricerca/remote-qa/v3-*.png`; esiti per singola voce nella specifica Remote V3.

- R-REM-41/42: a 320 e 390 px ho aperto due progetti insieme, espanso i rami fermi, recuperato due bozze diverse e inviato solo dopo il secondo tocco, dopo la scelta del progetto. Restano da verificare insieme più macchine con una spenta e le bozze fra rami.
- R-REM-43/44: tre risposte scritte hanno prodotto una sola risposta alla domanda, sia con `ask` sia con un modulo Studio. Con otto attività ho visto una sola frase, le ultime cinque attività e le tre precedenti espandibili. Dopo il caricamento delle miniature la distanza dal fondo era zero (`v3-final.png`). Stop ha lasciato il posto a Invia alla digitazione. Non provate le miniature nelle opzioni della domanda.
- R-REM-45: dalla chat ho aperto la seconda tavola, provato il pulsante interattivo, lo zoom e Adatta. Il simulatore ha ricevuto scelta con nota, commento sul punto (179, 209) e approvazione V2; V1 era segnalata come superata. `test/remote-design.test.ts` copre la destinazione. Restano da provare opzioni interattive e archivio misto sul dispositivo reale.
- R-REM-46/47: trascinamento, annullamento della cancellazione, aggiunta, avvio e ripresa esplicita dallo storico verificati dai comandi ricevuti. `test/remote-resume.test.ts` copre Principale libera e occupata. Nessun avvio di un worktree reale.
- Nessun overflow del documento a 320, 375 e 390 px nelle viste provate; verificati entrambi i temi e i bersagli principali, non tutti i controlli secondari.

---

Gli ID restano stabili. Una sostituzione conserva qui il requisito precedente, il successore e la data della conferma; una rimozione conserva motivazione e conferma dedicata dell'utente. Il piano operativo e le note di rilascio che toccano questi comportamenti devono indicare gli ID interessati. Le regole comuni sono in [AGENTS.md](../../AGENTS.md), sezione «Requisiti delle funzioni e tracciabilità».
