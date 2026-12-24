# Accesso agenti locali — contratto

Requisiti: [requisiti/accesso-agenti.md](requisiti/accesso-agenti.md) (R-AGA-01…36). Esempio per Hermes: [HERMES-MCP.md](HERMES-MCP.md).

Un agente che gira sullo **stesso computer** affida lavori a OMP Studio e li conduce fino alla fine tramite l'adapter MCP stdio `agent-mcp/studio-mcp.mjs`. Studio ne tiene una copia aggiornata in `<cartella dati>/agent-access/studio-mcp.mjs`: Impostazioni → Accesso agenti mostra la configurazione pronta. Serve Node.js 22 o successivo. Studio resta il proprietario di coda, dispatcher, corsie, sessioni, conferme e anteprime: l'adapter non lancia `omp`, non tocca file di Studio e non simula clic.

## Architettura

```
client MCP (Hermes, …) ──stdio──▶ agent-mcp/studio-mcp.mjs ──socket Unix 0600──▶ Studio (Rust)
                                                                          │ autentica, permessi, progetti
                                                                          ▼
                                                     WebView: coda, dispatcher, conferme, render host
```

- **Trasporto**: `~/Library/Application Support/sh.omp.studio/agent-access/studio.sock`, cartella 0700, socket 0600 (se i permessi non si possono impostare l'accesso non parte e Impostazioni mostra l'errore), controllo dell'uid del processo che si collega. Una richiesta per connessione (una riga JSON in, una riga JSON out), al massimo 32 connessioni servite insieme (oltre: `not_ready` immediato, `outcome: none`), risposta consegnata entro 30 s o abbandonata. Nessuna porta TCP, nessun relay. Su Windows il canale è una named pipe `\\.\pipe\omp-studio-agent-<id>`, aperta al solo utente che ha avviato Studio e chiusa ai client remoti. Prima di mandare il token l'adapter chiede a Studio una prova d'identità (`challenge`): Studio risponde con un HMAC-SHA256 del nonce fatto con l'impronta del token; se la prova non torna, l'adapter si ferma senza inviare token né argomenti. I client con l'adapter precedente restano accettati dal socket.
- **Accensione**: Impostazioni → Accesso agenti. Spento di fabbrica; spento, il socket non esiste.
- **Identità**: ogni client ha nome, permessi e ambito dei progetti. Studio conserva solo l'impronta SHA-256 del token; il token sta nel file credenziale `agent-access/clients/<id>.json` (0600), che l'adapter legge dal percorso in `OMP_STUDIO_MCP_CREDENTIAL`. La revoca cancella impronta e file.
- **Ambito dei progetti** (R-AGA-05, R-AGA-20): «Solo i progetti selezionati» (elenco di id) oppure «Tutti i progetti Studio, anche futuri». Con «tutti» valgono senza nuove spunte i progetti aperti, quelli chiusi che Studio conosce, le cartelle dirette della cartella dei progetti (Impostazioni → Generale) e i repository Git un livello sotto una cartella contenitore (es. `Flowe/flowe-os`), anche quelli che arriveranno. I client creati prima restano sul loro elenco: si allargano solo da Impostazioni, con una conferma, mantenendo id e credenziale.
- **Permessi**: `read` (stato, progetti, ricerca progetti, corsie, propri lavori, snapshot), `queue` (accodare, annullare un proprio lavoro in coda), `start` (avviare, fermare un proprio lavoro in corso), `present` (aprire un'anteprima nella finestra di Studio), `manage` (aprire, riaprire, creare e chiudere progetti), `answer` (condurre una conversazione). L'ambito dice **quali** progetti; `manage` dice se si possono **gestire**: uno non implica l'altro (R-AGA-21).
- **Attribuzione**: ogni azione che cambia qualcosa lascia un avviso nella sessione del progetto («Accesso agente (Hermes): …»), compresi messaggi e risposte alle domande, e una riga `agent-access` in `studio.log` (mai prompt o token).
- **Host**: ogni risposta porta `hostId` (stabile, di questa installazione). I tool accettano `hostId` facoltativo: se non è questo host la richiesta fallisce con `wrong_host`. V1 non inoltra mai lavoro a un'altra macchina; le copie di progetti che vivono su un altro computer rispondono `unsupported`.

## Tool

| Tool | Permesso | Effetto |
|---|---|---|
| `studio_status` | — | host, finestra pronta, permessi e progetti del client, capacità V1 |
| `studio_list_projects` | read | progetti nell'ambito, aperti o no, accodabili o no; `scope: selected\|all` |
| `studio_search_projects` | read | progetti aperti, chiusi noti a Studio e (ambito «tutti») cartelle della cartella dei progetti e repository dentro una cartella contenitore; filtro `query` |
| `studio_open_project` | manage | apre o riapre per `projectId`, o una cartella per `folder` (`nome` o `contenitore/nome`, ambito «tutti»), senza portarla in primo piano |
| `studio_create_project` | manage + ambito «tutti» | progetto locale nuovo nella cartella dei progetti (cartella + `git init`, niente GitHub) |
| `studio_close_project` | manage | chiude la scheda se Studio non chiederebbe conferma; non cancella nulla |
| `studio_list_lanes` | read | corsie aperte di un progetto con stato dell'agente (niente transcript) |
| `studio_enqueue_job` | queue | task vero nella coda del progetto, **solo avvio manuale** |
| `studio_start_job` | start | avvio con il dispatcher di Studio: **Principale se libera**, altrimenti worktree nuovo |
| `studio_get_job` | read | stato, motivo, domande, risultato, anteprime, aggiornamenti dopo il cursore |
| `studio_list_jobs` | read | lavori di questo client (per ritrovarli dopo un riavvio) |
| `studio_abort_job` | queue / start | annulla se in coda, ferma il turno se in corsa; solo lavori propri |
| `studio_present_preview` | present | apre l'anteprima nel viewer di Studio sulla corsia del lavoro |
| `studio_list_conversations` | read | conversazioni aperte nei progetti del client, anche quelle avviate dall'utente |
| `studio_get_conversation` | read | come `studio_get_job`, per `jobId` o `sessionId` |
| `studio_answer_question` | answer | riporta all'agente la risposta dell'utente |
| `studio_send_message` | answer | altro messaggio nella stessa conversazione, idempotente |
| `studio_take_control` / `studio_release_control` | answer | prende o restituisce la conduzione |
| `studio_list_roles` | read | ruoli di Studio, da passare come `role` a `studio_enqueue_job` |
| `studio_quota` | read | percentuale rimasta e azzeramento per fornitore, senza dati degli account |
| `studio_get_preview_snapshot` | read | nuovo render nel sandbox di Studio → PNG (`ImageContent`) e, a richiesta, HTML statico |

Tutti gli id sono espliciti: `projectId` (id del progetto in Studio, da `studio_list_projects`), `jobId` (id del task di Studio), `laneId`, `sessionId`, `previewId`. Nessun tool usa il progetto in primo piano.

## Accodare e avviare

`studio_enqueue_job {projectId, prompt, idempotencyKey}` usa la consegna idempotente della coda (la stessa del relay): il task e la ricevuta `agent:<clientId>:<chiave>` si scrivono nello stesso rename atomico di `.omp/tasks.json`. Risposta: `stage: "persisted"`, `created`, `autoStart: false`, `job`.

A un client **senza `read`** `enqueue`, `start` e `abort` (anche negli errori) restituiscono di `job` solo `ref`, `status`, `reason`, `attention`, `final` e `destination`: niente titolo, riepilogo, domande, corsia o anteprime. Anche della conferma sui file locali restano solo `confirmationId` e `kind`: nessun nome di file locale né percorso.

- Stessa chiave, stesso prompt → stesso `jobId`, `created: false`. Stessa chiave, prompt diverso → `conflict`. La chiave vale **per client, non per progetto**: riusarla in un altro progetto risponde `conflict` (l'id del lavoro nasce da client e chiave).
- Il confronto del prompt avviene prima della scrittura: due `enqueue` **simultanei** con la stessa chiave e prompt diversi possono restituire entrambi lo stesso lavoro (il primo arrivato). Usare una chiave nuova per ogni lavoro.
- Il task ha `manualStartOnly`: l'auto-avvio di Studio non lo prende, anche con l'auto-avvio del progetto acceso.

`studio_start_job {projectId, jobId, destination?}` usa il dispatcher comune della coda, lo stesso esecutore del telefono, senza dialoghi che spostano la finestra (R-AGA-24):

- `destination: "default"` (predefinita): la **Principale** del progetto (il suo branch principale, qualunque nome abbia) se non ha un turno o una consegna in corso. Una sessione aperta ma ferma non conta come agente al lavoro: il task apre una conversazione nuova nella Principale, non si accoda né si inserisce in quella esistente. Un **worktree nuovo** nasce solo se un altro agente lavora (o sta partendo) sulla Principale.
- Se la Principale è ferma per un altro motivo (quota esaurita) l'esito è `blocked` con `code: "main_blocked"` e il motivo; nessun worktree al suo posto. Un progetto riservato da un'automazione risponde `failed` con il motivo (il lavoro resta in coda). Oggi una Principale **a terminale** con un testo a metà nell'input conta come occupata e il lavoro va in un worktree nuovo: scostamento noto da R-AGA-24, che chiederebbe `blocked`.
- `destination: "new_worktree"`: worktree nuovo chiesto esplicitamente.
- La scelta la fa Studio al momento dell'avvio con una **riserva atomica della Principale per progetto**: due avvii simultanei (due client, o un client e l'auto-avvio) non possono mandare entrambi un prompt alla Principale; il secondo la trova occupata. Conferme del dispatcher e quote restano quelle di sempre.
- La risposta e `job.destination` portano `{kind: "main"|"worktree", laneId, branch, reason}`; `reason` è `main_idle`, `main_busy`, `new_lane_requested`, `lane_requested` o `resume` (oppure `null` se la scelta è avvenuta fuori da questa chiamata, per esempio dopo una conferma data in Studio). Lo stesso motivo compare nell'avviso nella sessione.

Esiti:

| `outcome` | Significato |
|---|---|
| `started` | partito; `laneId` e `destination` |
| `already_started` | era già partito (risposta a un retry), con la sua `destination` |
| `starting` | avvio in corso da un'altra chiamata |
| `needs_confirmation` | Studio chiede una conferma (file locali del worktree): la gira all'utente il client con `answer` (vedi «Conduzione»), altrimenti si dà in Studio. Non esiste più la conferma «troppi agenti attivi» (RAM-002) |
| `blocked` / `failed` | non partito; il lavoro resta in coda (`isError` nel risultato MCP); `code: "main_blocked"` per la Principale ferma |

Un secondo `start` sullo stesso lavoro non lo avvia due volte: decide lo stato del task (in coda, in partenza, partito) e le chiamate simultanee aspettano la prima.

### Più lavori sulla stessa Principale

Ogni task consegnato alla Principale apre una sessione nuova: `ref.sessionId` distingue i lavori consecutivi. Un lavoro concluso, quando la Principale passa al lavoro successivo, conserva stato (dal completamento registrato), riepilogo e anteprime letti mentre la sua sessione era aperta; i suoi aggiornamenti non includono mai quelli del lavoro dopo. Dentro la stessa sessione vale solo il turno del lavoro: un messaggio scritto dopo che il turno si è chiuso non lo riporta «in corso» e le sue domande non diventano del lavoro.

## Conduzione

Ogni conversazione ha un solo conduttore (`control.owner`): `you`, `user` o `other_client`.

- Un lavoro avviato con `studio_start_job` da un client con `answer` e `read` è condotto dal client. Il controllo resta suo solo finché l'accesso è acceso e in ascolto, il client esiste ancora con `read` e `answer` e il progetto è nel suo ambito; altrimenti torna all'utente e le notifiche riprendono. Studio non annuncia le sue domande: il client legge `questions[]`, le gira all'utente e risponde con `studio_answer_question`.
- Un consenso sui file locali annullato o un avvio fatto in Studio restano all'utente: la conduzione è del singolo avvio riuscito, non del lavoro. Il consenso sui file locali lo risponde solo il client che ha chiesto quell'avvio (con `start`); un avvio dell'utente risponde `user_in_control`.
- Un Piano da approvare non passa dal client: resta in Studio, viene annunciato all'utente e il client lo legge come `waiting` con `reason: "plan_review"`.
- `questions[].fields[]` descrive ogni campo: `kind` (`choice`, `multi_choice`, `text`), `options[].value` da rimandare identico, `required`, `allowsText`. `current` mostra il valore o la scelta che partirebbe senza risposta (testo precompilato, scelta attuale, carte): il client la mostra prima di inviare. `recommended` è un consiglio, mai una risposta. `decide: true` lascia scegliere all'agente di programmazione, solo se l'utente lo ha detto.
- In Studio la chat resta visibile, con il bordo retinato e «Controllata da <client>». Un clic passa il controllo all'utente, compresa la domanda aperta. Anche rispondere o scrivere dal telefono lo passa all'utente.
- Da quel momento la lettura riporta `owner: "user"` e `takenByUser: true`; `answer_question`, `send_message` e `abort` rispondono `user_in_control` senza effetti. `studio_take_control` lo riprende: va chiamato solo se l'utente lo chiede.
- Senza `answer` le domande restano in Studio.
- `needs_confirmation` sui file locali: `requestId` è `confirmation.confirmationId` e la risposta `[{id: "files", selected: [...]}]`; un elenco vuoto non copia nulla. `studio_send_message` segna il messaggio come inviato solo dopo la consegna: se Studio si ricarica o si chiude durante l'invio, il retry con la stessa chiave risponde `failed` con `outcome: "unknown"` invece di un falso `already_sent`.

`activity.processAlive` dice che il processo risponde, `activity.lastProgressAt` quando si è visto l'ultimo progresso. `files[]` elenca i file modificati con gli strumenti di omp; quelli cambiati da comandi di shell non compaiono. `quotaAlert` è valorizzato quando la quota del fornitore in uso è bassa o esaurita.

Studio conserva la ricevuta degli ultimi 200 lavori: dopo un riavvio, o quando la corsia passa ad altro, restano esito, riepilogo, anteprime, file e motivo della destinazione.

## Progetti

`location` porta le ultime due cartelle del percorso, senza unità Windows né cartella dell'utente (per esempio `C:\dev` → `dev`, `/Users/mario/app` → `app`), e distingue i progetti con lo stesso nome senza esporre percorsi assoluti o nomi utente.


- `studio_search_projects {query?}` → `projects[]` con `state`: `open` (con i dati di `studio_list_projects`), `closed` (noto a Studio, si riapre per `projectId`), `folder` (solo ambito «tutti»: cartella mai aperta, si apre per il suo valore `folder`). Le cartelle sono i figli diretti della cartella dei progetti (`folder: "nome"`) e, dentro un figlio che **non** è già un repository, le sottocartelle che sono repository Git principali (`folder: "contenitore/nome"`, `.git` cartella; i worktree con `.git` file restano fuori; massimo 50 sottocartelle esaminate per contenitore). `query` confronta anche il nome del contenitore. Nessun percorso assoluto, nessun livello più profondo; massimo 100 risultati (`more`).
- `studio_open_project {projectId}` o `{folder}` → `opened` / `already_open`, `focus: "not_requested"`: il progetto entra nella barra senza cambiare quello in primo piano. Riaprire conserva l'id del progetto. Una cartella deve comparire nell'elenco di `studio_search_projects` e passa dagli stessi controlli del telefono sul percorso reale canonicalizzato: un livello per volta per `contenitore/nome` (contenitore figlio diretto della radice, repository figlio diretto del contenitore, link simbolici risolti).
- `studio_create_project {name}` → `created`: cartella nuova nella cartella dei progetti con `git init`, aperta senza primo piano. Solo progetti locali: niente repository GitHub né remote. Un nome già presente è `rejected`.
- `studio_close_project {projectId}` → `closed` (`deleted: false`), `already_closed`, oppure `needs_confirmation` con `reasons` (`agent_working`, `unsaved_changes`, `queued_tasks` salvo «mantieni la coda» nelle Impostazioni, `automation_running`) e nulla cambia: la scheda si chiude da Studio. Chiudere non cancella file, coda o sessioni. Le copie di un'altra macchina rispondono `unsupported`.

Fuori perimetro per costruzione: percorsi arbitrari, comandi, segreti, impostazioni globali, pubblicazione GitHub, altre macchine.

## Stato del lavoro

`studio_get_job` restituisce `job` con `status` e `reason`:

| `status` | Da dove viene |
|---|---|
| `queued` | task in coda (`manual_start`, `scheduled`) |
| `starting` | task in partenza (`dispatching`) |
| `waiting` | conferma del dispatcher aperta (`dispatch_confirmation`), domanda dell'agente (`agent_question`, con `questions[]`), quota esaurita (`quota_blocked`), Piano da approvare in Studio (`plan_review`), attenzione dell'agente (`agent_attention`) |
| `running` | sessione della corsia al lavoro |
| `completed` | completamento registrato da Studio o turno chiuso con risposta; `result.summary` è l'ultima risposta dell'agente (max 4000 caratteri) |
| `failed` | il turno è finito con errore |
| `interrupted` | interrotto (`aborted`), processo dell'agente chiuso, corsia chiusa |
| `cancelled` | uscito dalla coda senza partire (cancellato in Studio o da `studio_abort_job`) |
| `unknown` | la sessione del lavoro non è aperta in Studio (es. dopo un riavvio): aprire la corsia in Studio |

`attention: true` = serve Maurizio; `final: true` = stato finale. Le domande (`questions[]`) e le conferme portano `where` (dove rispondere in Studio) : `answerIn` dice se risponde il client (`client`) o l'utente in Studio (`studio`).

### Cursore

Ogni `studio_get_job` restituisce `cursor`, `updates[]` (dopo il cursore, max 50, `more` se ce ne sono altri) e `cursorExpired`. Gli aggiornamenti contengono solo testo dell'assistente (max 1000 caratteri), nome e stato dei tool, anteprime (con `previewIds`) e avvisi di errore: mai prompt, ragionamento, argomenti od output dei tool. Il cursore vale per un avvio di Studio e una sessione: dopo un riavvio di Studio è scaduto (`cursorExpired: true`, nessun aggiornamento, `job` è lo snapshot coerente e il nuovo cursore riparte dalla fine).

## Anteprime

`job.previews[]` elenca i `studio_preview` della sessione del lavoro, chiamati come tool o come comando dentro `bash` (omp ne registra l'esito in `details.toolCommands`; un file in `proto/` scritto senza il tool non è un'anteprima del lavoro): `previewId` (id della chiamata tool, oppure `<id del bash>:<indice del comando>`), `kind` (`html`/`svg`), `title`, `filePath` (`proto/<nome>.html` nella corsia), `render`:

- `pending` (in produzione), `rendered` (Studio ha confermato il render senza errori), `render_errors`, `unconfirmed` (Studio non ha confermato in tempo), `failed` (file non salvato).

`studio_present_preview` apre l'anteprima nel viewer di Studio sulla corsia del lavoro e porta la vista di Studio su quella corsia; non chiede il fuoco del sistema. L'arrivo di un evento `preview://new` non cambia mai la vista: lo fa solo questa azione esplicita. Se Studio sta mostrando la copia **di un'altra macchina** dello stesso progetto la richiesta è `rejected` senza effetti: il passaggio fra copie (che porta con sé le modifiche non committate) lo decide Maurizio in Studio.

`studio_get_preview_snapshot` fa rendere di nuovo il file al render host nascosto di Studio (stesso iframe `sandbox="allow-scripts"`, stessa CSP e stesso harness del viewer) e restituisce:

- un PNG (o JPEG oltre ~500 KB) come `ImageContent`, **solo se il render riesce**; altrimenti `render_failed` con `render: render_errors|unconfirmed` e nessuna immagine;
- con `includeHtml: true`, l'HTML statico autosufficiente del DOM renderizzato: niente script né gestori, CSP `default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:` (nessuna esecuzione, nessuna rete). Interattività, immagini e font remoti non sono inclusi. Senza `includeHtml` l'HTML non viene nemmeno prodotto. Se PNG e HTML insieme superano circa 10 MB l'HTML resta fuori (`htmlOmitted: "too_large"`, voce in `unavailable`) e il PNG arriva comunque.

Il client passa solo `previewId`: nessun percorso o URL arriva da fuori, e un `previewId` che non è della sessione del lavoro risponde `not_found`. Non supportati in V1 (`unsupported`): diagrammi `studio_diagram`, browser live, anteprime dinamiche, anteprime su un'altra macchina. Il render usa React, Babel, Tailwind e lucide spediti dentro Studio, come il viewer: funziona anche senza rete.

La cattura non aspetta più un frame di animazione che WebKit non consegna quando la finestra di Studio non è visibile (Studio dietro altre finestre mentre l'agente lavora): prima lo snapshot finiva sempre `unconfirmed` in quel caso. Verificato su WebKit fuori dall'app (vista senza finestra, stesso harness e stesso iframe sandbox); nell'app installata non ancora.

## Errori

Ogni errore ha `code`, `message` e `outcome`: `none` = Studio garantisce che non è successo niente; `unknown` = non si sa (timeout di un'operazione che cambia qualcosa, finestra ricaricata, accesso spento o client revocato mentre la richiesta era in corso). Il timeout di una lettura (`status`, elenchi, `get_job`, snapshot, ricerca) è sempre `outcome: none` e si può ripetere.

| `code` | Quando |
|---|---|
| `studio_unavailable` | Studio chiuso o accesso spento (socket assente); con `outcome: unknown`, accesso spento o client revocato mentre la richiesta era già in corso (Studio non esegue più il passo che cambia qualcosa) |
| `not_ready` | finestra di Studio non ancora pronta o ricaricata, oppure troppe connessioni insieme: riprovare fra poco |
| `unauthenticated` | credenziale assente, illeggibile o revocata |
| `forbidden` | permesso mancante |
| `project_not_allowed` | progetto non ammesso per il client |
| `wrong_host` | `hostId` di un'altra macchina |
| `not_found` | progetto non aperto, lavoro di un altro client, anteprima non del lavoro |
| `conflict` | chiave di idempotenza già usata con un altro testo, oppure conversazione condotta da un altro client |
| `user_in_control` | la conversazione la conduce l'utente in Studio |
| `rejected`, `failed`, `unsupported`, `invalid_request` (anche un `projectId` con caratteri di controllo o oltre 256 caratteri), `render_failed`, `timeout` | come da nome |

## Timeout, riavvii e chiusure

- **Timeout di `enqueue`** (`outcome: unknown`): ripetere con la **stessa** chiave è sicuro: restituisce il lavoro se era stato scritto, lo crea se no.
- **Timeout di `start`**: leggere `studio_get_job`. Se `running`/`waiting`/`starting` è partito; se `queued` l'avvio non è arrivato al dispatcher e si può ripetere `start`. Limite noto: se Studio si chiude proprio durante l'avvio, il task torna `queued` alla riapertura (Studio non salva lo stato «in partenza») anche se l'agente avesse già ricevuto il prompt; in quel caso controllare in Studio prima di riavviare.
- **Hermes si chiude**: nessun effetto. Il lavoro continua in Studio; alla ripresa `studio_list_jobs` o `studio_get_job` con il `jobId` salvato.
- **Studio si chiude**: il socket viene tolto all'uscita (`studio_unavailable`); la preferenza resta accesa e alla riapertura il socket torna. Un socket rimasto da un'uscita brusca si rimuove all'avvio solo se la connessione è rifiutata (nessuno in ascolto); con un altro errore l'accesso non parte e Impostazioni mostra il motivo. La coda e le ricevute restano su disco; un lavoro in corsa si ferma con la sessione dell'agente, come per ogni sessione di Studio. Alla riapertura il lavoro si ritrova per `jobId`; i cursori sono scaduti; finché la sessione della corsia non è riaperta in Studio lo stato può essere `unknown`.
- **Revoca o spegnimento**: le richieste successive rispondono `unauthenticated` (revoca) o `studio_unavailable` (spegnimento). Una richiesta già in corso si chiude subito con `studio_unavailable` e `outcome: unknown`: se Studio non aveva ancora accodato, avviato, interrotto, aperto o chiuso, non lo fa più. I lavori già accodati o avviati restano in Studio.

## Limiti

- L'approvazione di un Piano e le conversazioni del Laboratorio restano in Studio.
- Da un'altra macchina collegata la scheda di una domanda affidata a un client compare ancora.
- Gli aggiornamenti si leggono solo con la conversazione aperta in Studio; dopo resta la ricevuta.
- Nessuna notifica push: il client interroga `studio_get_job`.
- Per un singolo lavoro si sceglie il ruolo (`role`), non un modello qualsiasi.
- Le ricevute di consegna durano 30 giorni: oltre, `studio_get_job`/`studio_list_jobs` non ritrovano più il lavoro (`not_found`) e la stessa chiave crea un lavoro nuovo. Studio conserva lo storico degli ultimi 50 lanci per progetto: un lavoro partito e uscito da quello storico può risultare `cancelled` (`removed_from_queue`).
- `studio_list_jobs` restituisce gli ultimi 50 lavori del client, dopo il filtro per progetto.
- Un lavoro finale (`completed`, `failed`, `interrupted`) letto mentre la sua sessione era aperta resta finale quando la corsia passa al lavoro dopo; dopo un riavvio di Studio vale solo il completamento registrato, altrimenti `unknown`.
