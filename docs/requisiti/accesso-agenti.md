# Accesso agenti locali (MCP) — registro dei requisiti

**Data dell'accordo:** 2026-12-08. **Fonte:** richiesta dell'utente nella sessione del 2026-12-08 («Implementa una prima integrazione locale, utilizzabile, per permettere a Hermes di affidare lavori a OMP Studio e mostrarne i risultati a Maurizio»).
**Contratto per i client:** [AGENT-ACCESS.md](../AGENT-ACCESS.md). **Esempio per Hermes:** [HERMES-MCP.md](../HERMES-MCP.md).

Questo documento è la fonte di verità dei requisiti concordati per l'accesso locale di un agente esterno (per primo Hermes) a Studio. «Attivo» significa vincolante; implementazione e verifica sono indicate separatamente. Ogni verifica riporta data, scenario, risultato e prova.

## Fonti e motivazione

Citazioni dell'utente dalla richiesta del 2026-12-08:

- **F1 — Proprietà:** «Studio resta il proprietario di sessioni, corsie, coda, approvazioni e anteprime. Non lanciare omp direttamente da Hermes, non simulare clic e non scrivere nei database o negli store aggirando le azioni dell'app.»
- **F2 — Riuso:** «Riusa la logica di dominio, non i privilegi di uno dei due canali. Riusa la coda, il dispatcher, le conferme e la proiezione degli store [...] non costruire stati paralleli.» «Non esporre comandi riservati al collegamento fra computer.»
- **F3 — Accesso:** «Accesso locale esplicito, spento inizialmente. Consegna un piccolo adapter MCP stdio installabile localmente, collegato all'istanza Studio con IPC locale autenticato [...] credenziali dedicate, revocabili e non esposte in argomenti, log o output. Nessun relay obbligatorio per il Mac locale, niente porta LAN, copia di cookie telefono, pairing fittizio o chiave peer. Distingui chi può leggere, accodare, avviare e presentare un'anteprima; consenti progetti selezionati. Attribuisci le azioni a Hermes.»
- **F4 — Esiti senza effetti:** «App chiusa, frontend non pronto, accesso revocato e progetto non autorizzato devono dare esiti strutturati e senza effetti.» «Qualsiasi passaggio a un'altra macchina in V1 è fuori perimetro.»
- **F5 — Coda reale:** «tool tipizzati e piccoli: stato/capacità e ricerca di progetti e corsie; accoda; avvia; leggi stato e aggiornamenti; interrompi il proprio lavoro.» «Non scegliere il progetto in primo piano come fallback. Se offri «solo accoda», accertati che l'auto-dispatch non lo avvii.» «Retry della stessa richiesta mutante con la stessa chiave = stesso esito/ID.» «Non approvare automaticamente richieste dell'agente o del dispatcher.»
- **F6 — Feedback riprendibile:** «stato e motivo [...] Aggiungi un cursore [...] se la V1 non può riprodurre gli eventi dopo riavvio, segnala il cursore scaduto e restituisci uno snapshot coerente. Non lasciare una chiamata MCP aperta per la durata del lavoro.» «Non esporre la cronologia di altri lavori o output sensibile di default.»
- **F7 — Anteprima su due superfici:** «riferimento stabile correlato al lavoro [...] azione esplicita per presentare l'artefatto nella finestra di Studio [...] Non cambiare progetto o rubare focus solo perché è arrivato un evento. Per Hermes, restituisci se possibile uno snapshot PNG del render riuscito come MCP ImageContent [...] Nessuna lettura di path o navigazione verso URL arbitrari.»
- **F8 — Perimetro:** «Non esporre strumenti generici per shell, PTY, SQL, IPC o chiamate relay. Non allargare accesso a credenziali, segreti, impostazioni globali o procedure di rilascio. [...] Mantieni i tool indipendenti da Hermes.»

## Requisiti

| ID | Requisito | Fonte |
|---|---|---|
| R-AGA-01 | L'accesso agenti è spento all'installazione; si accende solo da Impostazioni → Accesso agenti. Spento, non esiste alcun socket. | F3 |
| R-AGA-02 | Trasporto: socket Unix locale con permessi del solo utente (cartella 0700, socket 0600) nella cartella dati dell'app. Nessuna porta TCP, nessun relay, nessuna credenziale del telefono o del collegamento fra computer. | F3 |
| R-AGA-03 | Ogni client ha un'identità dedicata (nome, permessi, progetti) e un token casuale a 256 bit. Studio conserva solo l'impronta SHA-256; il token sta in un file credenziale 0600 che l'adapter legge dal percorso indicato. Il token non compare in argomenti, log, output dei tool o nell'interfaccia. La revoca cancella impronta e file. | F3 |
| R-AGA-04 | Permessi separati: `read` (stato, progetti, corsie, lavori propri, snapshot), `queue` (accodare, annullare un proprio lavoro ancora in coda), `start` (avviare, interrompere un proprio lavoro in corso), `present` (aprire un'anteprima nella finestra di Studio). | F3 |
| R-AGA-05 | Solo i progetti selezionati per il client sono visibili e utilizzabili; ogni altro progetto risponde `project_not_allowed` senza effetti. | F3, F4 |
| R-AGA-06 | Le azioni che cambiano qualcosa si attribuiscono al client con un avviso nella sessione del progetto («Accesso agente (nome): ...») e una riga in `studio.log` (mai prompt né token). | F3 |
| R-AGA-07 | Esiti strutturati e senza effetti per: Studio chiuso o accesso spento (`studio_unavailable`), finestra non pronta (`not_ready`), credenziale assente/revocata (`unauthenticated`), permesso mancante (`forbidden`), progetto non autorizzato (`project_not_allowed`), host diverso (`wrong_host`). | F4 |
| R-AGA-08 | Ogni risposta porta l'id dell'host locale; un `hostId` diverso è rifiutato. Nessuna scelta automatica di un'altra macchina; un progetto aperto come copia di un'altra macchina non è accodabile in V1. | F4 |
| R-AGA-09 | Tool piccoli e tipizzati: stato/capacità, elenco progetti, elenco corsie, accoda, avvia, stato lavoro con aggiornamenti, elenco lavori propri, interrompi, anteprima (presenta, snapshot, artefatto). Nessun tool generico. | F5, F8 |
| R-AGA-10 | «Accoda» crea un task vero nella coda del progetto (`.omp/tasks.json`) con la semantica esistente «solo avvio manuale» (`manualStartOnly`): l'auto-avvio non lo prende. Il progetto è sempre esplicito. | F5 |
| R-AGA-11 | Idempotenza: «accoda» con la stessa chiave dello stesso client restituisce lo stesso lavoro (consegna idempotente già esistente, ricevuta nel file di coda); «avvia» sullo stesso lavoro non crea un secondo avvio (decide lo stato del task). | F5 |
| R-AGA-12 | «Avvia» usa il dispatcher di Studio in una corsia worktree nuova (destinazione isolata) e distingue `started`, `already_started`, `starting`, `needs_confirmation`, `blocked`, `failed`. Le conferme non si approvano dal client: si restituiscono con il modo di raggiungerle in Studio. | F5 |
| R-AGA-13 | Stato del lavoro per id: `queued`, `starting`, `running`, `waiting` (conferma o risposta), `completed`, `failed`, `interrupted`, `cancelled`, `unknown`, con motivo, corsia e sessione. Le domande aperte si elencano senza risposta dal client. | F5, F6 |
| R-AGA-14 | Cursore per gli aggiornamenti nuovi del lavoro; dopo un riavvio di Studio o un cambio di sessione il cursore risulta scaduto e la risposta porta uno snapshot coerente e un cursore nuovo. Nessuna chiamata resta aperta per la durata del lavoro. | F6 |
| R-AGA-15 | Gli aggiornamenti contengono solo testo dell'assistente (troncato), nome e stato dei tool, domande e anteprime del lavoro stesso: niente argomenti od output dei tool, niente ragionamento, niente altri lavori. | F6 |
| R-AGA-16 | Ogni anteprima `studio_preview` del lavoro ha un riferimento stabile (progetto, corsia, sessione, id) con tipo, titolo e stato del render (`rendered`, `render_errors`, `unconfirmed`, `failed`, `pending`). L'id deve appartenere al lavoro. | F7 |
| R-AGA-17 | «Presenta» apre l'anteprima nel viewer di Studio sul progetto e sulla corsia del lavoro, senza portare la finestra in primo piano. L'arrivo di un evento non cambia mai la vista. | F7 |
| R-AGA-18 | Snapshot: Studio rende di nuovo il file del lavoro nel sandbox esistente (render host nascosto) e restituisce un PNG solo se il render è riuscito; insieme, un HTML statico autosufficiente (DOM renderizzato, senza script, CSP che vieta l'esecuzione). Anteprime dinamiche, browser live o di un'altra macchina: `unsupported`. Nessun percorso o URL arriva dal client. | F7 |
| R-AGA-19 | Esempio di configurazione Hermes, comando di smoke test e contratto per riprendere un lavoro come documentazione separata; il profilo Hermes reale non si tocca. | F8 |

## Stato dei requisiti

| ID | Stato del requisito | Implementazione | Verifica |
|---|---|---|---|
| R-AGA-01…05, 07, 08 | Attivi, approvati il 2026-12-08 | 2026-12-08: `src-tauri/src/agent_access/`, Impostazioni → Accesso agenti | 2026-12-08: test Rust e adapter (vedi «Prove»); UI e percorso reale nell'app da provare |
| R-AGA-06 | Attivo, approvato il 2026-12-08 | 2026-12-08: avviso nella sessione (`setup.ts`) e riga `agent-access` in `studio.log` | Da provare nell'app |
| R-AGA-09…16 | Attivi, approvati il 2026-12-08 | 2026-12-08: `handler.ts`, `jobs.ts`, `setup.ts`, adapter | 2026-12-08: test con contesto simulato; scenario reale (coda vera, avvio in corsia, domanda, risultato) da provare nell'app |
| R-AGA-17, 18 | Attivi, approvati il 2026-12-08 | 2026-12-08: `presentAgentPreview` in `+page.svelte`, render host e harness | 2026-12-08: test della logica; anteprima vera nella GUI e PNG reale **non provati** (demo con seconda istanza non autorizzata) |
| R-AGA-19 | Attivo, approvato il 2026-12-08 | 2026-12-08: `docs/HERMES-MCP.md`, `agent-mcp/smoke.mjs` | Client Hermes di prova non eseguito (scelta dell'utente) |

## Mappa dell'implementazione

| Parte | File |
|---|---|
| Socket, credenziali, permessi, attesa delle risposte | `src-tauri/src/agent_access/` |
| Logica dei comandi (stati del lavoro, cursore, anteprime) | `src/lib/agentAccess/handler.ts`, `src/lib/agentAccess/jobs.ts` |
| Collegamento agli store di Studio | `src/lib/agentAccess/setup.ts`, `src/routes/+page.svelte` |
| Render dello snapshot | `src/lib/prototype/PreviewRenderHost.svelte`, `src/lib/prototype/renderRequests.ts`, `src/lib/prototype/harness.ts` |
| Impostazioni | `src/lib/components/settings/AgentAccessSection.svelte`, `src/lib/agentAccess/store.svelte.ts` |
| Adapter MCP | `agent-mcp/studio-mcp.mjs`, `agent-mcp/smoke.mjs` |

## Prove

Le prove vengono registrate qui con data, scenario ed esito.

- **2026-12-08, Rust** — `cargo test --lib agent_access`, 13 test verdi: accesso spento di fabbrica; token mai nella configurazione né nello stato, file credenziale 0600 e cartella 0700; credenziale assente, sconosciuta o revocata → `unauthenticated`; accesso spento → `studio_unavailable`; permesso mancante → `forbidden`; progetto non ammesso → `project_not_allowed`; host diverso → `wrong_host`; operazione sconosciuta → `unsupported`; finestra non pronta → `not_ready` senza comandi alla finestra; timeout → `outcome: unknown`; ricarica della finestra libera i comandi in attesa; socket 0600 che sparisce allo spegnimento; **adapter Node vero contro socket vero** (not_ready, round trip con il client autenticato, forbidden, project_not_allowed, revoca anche con copia del token, accesso spento).
- **2026-12-08, TS** — `test/agent-access.test.ts` (13) e `test/agent-mcp-adapter.test.ts` (5): retry con la stessa chiave senza doppioni e `conflict` con prompt diverso; task `manualStartOnly`; progetto non ammesso, copia remota, input non validi; lavori di un altro client invisibili; avvio unico con richieste ripetute o simultanee; conferma del dispatcher restituita e mai approvata; blocco dell'avvio come esito; cursore, aggiornamenti senza prompt/ragionamento/output dei tool, cursore scaduto dopo riavvio; domande come `waiting`; annulla/interrompi con permessi; anteprima del lavoro presentata sulla sua corsia; anteprima estranea `not_found`, tool non supportato, render fallito o non confermato senza immagine; MCP stdio (handshake, elenco tool senza tool generici), ImageContent con metadati separati, token mai nell'output.
- **2026-12-08, build** — `npm run check` 0 errori; build di debug completa dell'app (`tauri build --debug --bundles app`) riuscita, bundle **non avviato** e cancellato: l'utente ha scelto di non avviare una seconda istanza.
- **2026-12-08, integrazione** — portato in `main` su richiesta dell'utente («ok implementa in main e poi pubblichi build nightly»); `npm run verify:nightly` verde (tipi, clippy, test TS, relay, frontend, Rust).
- **2026-12-08, prova reale con Hermes (Studio della Nightly precedente)** — job MCP `33541561-…` nella corsia `wt-2`: accodamento, avvio e ripresa per id/cursore riusciti; turno `completed` ma `job.previews = []`. Causa 1: l'agente ha chiamato `studio_preview` come comando dentro `bash` (`details.toolCommands`), e `jobs.ts` riconosceva solo la chiamata nativa. Causa 2, indipendente: il markup HTML/CSS passava dal wrapper React/Babel, le graffe del CSS dentro JSX rompevano Babel e nel sandbox restava solo «Script error. (line 0:0)».
- **2026-12-08, correzione** — anteprime riconosciute anche da `details.toolCommands` (`previewId` = `<id bash>:<indice>`, solo `mode: execute`, solo dettagli scritti da omp), `previewIds` negli aggiornamenti; frammenti di solo markup avvolti in un documento statico senza script (`extensions/studio-diagram.ts`, `src/lib/prototype/wrapper.ts`). Prove: `test/agent-access.test.ts` (riconoscimento, presenta sulla corsia del lavoro, snapshot; errore di render senza immagine; `--help` e bash senza tool ignorati), `test/studio-preview.test.ts` (frammento statico senza script, JSX ancora da Babel); il transcript reale del job riletto con il nuovo `jobs.ts` dà `toolu_019C…:0`, `render_errors`, `Script error.`; la stessa card resa in WebKit headless in un iframe `sandbox="allow-scripts"`: wrapper vecchio «Script error.», wrapper nuovo nessun errore e card visibile.
- **Non provato**: Studio reale con il nuovo codice (render host, snapshot PNG, anteprima nella finestra con un nuovo job MCP), UI delle Impostazioni. Serve installare la Nightly e riavviare Studio, cosa che spetta all'utente.
