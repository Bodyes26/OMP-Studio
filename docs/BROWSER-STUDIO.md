# Browser Studio — Specifica storica

> **Rimosso il 2026-12-23.** Il pannello descritto qui non è più nell'app. Il documento resta come riferimento per un eventuale motore Chromium dentro Studio. Requisiti e motivi: [`requisiti/browser-studio.md`](requisiti/browser-studio.md).

**Stato:** S38-S47 implementati (contratto `browser-live-v1`, broker/Chromium gestito, stream binario BLF1, BrowserViewer centrale, control epochs, takeover privato, policy origini top-level, ticket fail-closed e redazione dati, inspector mirato, dialoghi/popup/file/recording, Chrome Relay su tab autorizzata, hardening di recovery/concorrenza/memoria/accessibilità e matrice E2E).

**Gate:** R23 SOSPESO (2026-11-12). Il runtime di S38-S47 stava su branch locali di un clone di `can1357/oh-my-pi` mai pubblicati, e il clone è stato cancellato. L'`omp` pubblico (18.19.0) non annuncia `browser-live-v1`: gli utenti vedono il renderer a screenshot e lo smoke reale con `browser_origin_decision` non è mai stato possibile. Nuova direzione in `DECISIONS.md`, «Gate R23 sospeso: Chromium posseduto da Studio». Le sezioni sul runtime (broker, `BrowserLiveServer`, Relay) descrivono codice che non esiste più.

**Ultimo aggiornamento:** 2026-11-12

**Owner documentale:** ogni agente che completa uno step S38-S47

Questo documento e la fonte autoritativa per l'implementazione del Browser Studio. Gli agenti assegnati agli step in `docs/PLAN.md` devono leggerlo prima di modificare codice e aggiornarlo al termine del proprio step con i dettagli realmente implementati. Non devono ripetere la ricerca sui competitor ne introdurre una seconda architettura.

## 1. Problema

Il tool `browser` del runtime OMP controlla oggi un processo Chromium/Chrome separato tramite Puppeteer e Chrome DevTools Protocol (CDP). Quando il browser e headed, Windows mostra una finestra desktop esterna. Studio riceve soltanto eventi discreti `tool_execution_start`, `tool_execution_update` e `tool_execution_end`, piu screenshot allegati al risultato.

Il viewer centrale esistente non puo ospitare quella sessione:

- `src/lib/components/PreviewViewer.svelte` renderizza prototipi locali in un iframe `srcdoc` sandboxed;
- `extensions/studio-diagram.ts` genera file statici sotto `proto/` e notifica Studio tramite file JSON;
- `src-tauri/src/previews.rs` osserva le notifiche e apre il prototipo;
- `src/lib/agent/tools/renderers/Browser.svelte` mostra solo riepilogo e screenshot del tool `browser` nel transcript.

`PreviewViewer` non ha navigazione HTTP generale, profilo, cookie, Windows Authentication o un endpoint CDP. Deve restare dedicato ai prototipi statici e non va trasformato in un browser.

## 2. Risultato di prodotto

Quando un agente invoca il tool standard `browser`:

1. il runtime apre o riusa un Chromium gestito senza finestra desktop;
2. Studio passa alla superficie Browser nella colonna centrale;
3. utente e agente vedono e controllano la stessa tab;
4. il primo input umano interrompe atomicamente l'agente;
5. login, password e CAPTCHA possono avvenire in takeover privato;
6. console, rete, elementi e azioni sono ispezionabili senza aprire DevTools completo;
7. quando serve una sessione autenticata personale, l'utente puo collegare una singola tab del proprio Chrome tramite OMP Browser Relay.

Il tool resta `browser`: non introdurre un tool concorrente `studio_browser`.

## 3. Decisioni vincolanti

Le decisioni seguenti sono gia state prese e non vanno riaperte durante gli step:

1. **Superficie distinta.** Creare un BrowserViewer dedicato; non estendere `PreviewViewer`.
2. **Motore predefinito.** Chromium gestito dal runtime OMP, senza finestra desktop, trasmesso dentro Studio.
3. **Coerenza multipiattaforma.** Non usare WebView2/WKWebView/WebKitGTK come motore automatico: cambierebbe comportamento per sistema operativo e non offrirebbe un CDP uniforme.
4. **Niente CEF nel bundle.** Non incorporare Chromium Embedded Framework dentro Tauri: peso, aggiornamenti di sicurezza e duplicazione del runtime non sono giustificati.
5. **Confine runtime/Studio.** Il runtime OMP possiede browser, CDP, profili, tab e broker; Studio possiede presentazione, input utente e inspector. Il CDP grezzo non viene esposto al frontend Svelte.
6. **Trasporto dedicato.** Frame live e input usano un canale locale autenticato separato dal transcript RPC. Gli eventi tool esistenti restano per lifecycle, risultato e fallback.
7. **Profilo per progetto, tab per chat.** Cookie e storage persistono per progetto; ownership di tab e controllo appartengono alla chat.
8. **Controllo esclusivo.** Agente e utente non inviano input contemporaneamente. Il primo input umano incrementa il control epoch e invalida le azioni agente obsolete.
9. **Ritorno esplicito.** Dopo il takeover l'agente riprende solo tramite “Restituisci controllo”.
10. **Takeover privato.** Durante input sensibile Studio continua a mostrare localmente la pagina, ma agente, transcript, registrazione, DOM, console e rete non ricevono dati.
11. **Origini.** Navigazione top-level automatica per `localhost` e `127.0.0.1`; nuova origine remota solo dopo consenso per progetto. Un redirect non autorizzato sospende l'agente.
12. **Chrome personale opzionale.** Collegare una tab scelta tramite OMP Relay; non controllare direttamente l'intero profilo e non copiarne i database.
13. **Inspector mirato.** Element picker, Console, Network, Actions, viewport, screenshot e registrazione; non incorporare Chrome DevTools completo.
14. **Fallback compatibile.** Runtime o Studio privi della capability live continuano a usare il renderer screenshot attuale.
15. **Nessun servizio cloud.** Broker, stream, profili e artefatti restano locali.

## 4. Riferimenti verificati

La ricerca e gia stata completata. Gli step non devono ripeterla.

### T3 Code

Pattern principale adottato:

- Chromium embedded;
- CDP e runtime Playwright iniettato;
- profili persistenti isolati;
- toolkit MCP browser;
- control epochs;
- input umano attendibile che interrompe l'agente.

Fonti:

- <https://github.com/pingdotgg/t3code/blob/main/apps/desktop/src/preview/BrowserSession.ts>
- <https://github.com/pingdotgg/t3code/blob/main/apps/desktop/src/preview/Manager.ts>
- <https://github.com/pingdotgg/t3code/blob/main/apps/desktop/src/preview/PickPreload.ts>
- <https://github.com/pingdotgg/t3code/blob/main/apps/server/src/mcp/toolkits/preview/tools.ts>

T3 Code e Electron: OMP Studio adotta control epochs, isolamento e UX, non la sua topologia `<webview>`.

### Cursor

Pattern adottato: sessione persistente per workspace e policy per origine.

- <https://cursor.com/docs/agent/tools/browser>

### Claude

Pattern adottato: browser pulito per sviluppo, Chrome personale opzionale e takeover manuale per login/CAPTCHA.

- <https://code.claude.com/docs/en/chrome>
- <https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool>

### Hermes

Pattern adottato: broker autenticato, separazione driver/supervisor/controller e trattamento esplicito di dialoghi e frame cross-origin.

- <https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/browser.md>
- <https://github.com/NousResearch/hermes-agent/blob/main/website/docs/developer-guide/browser-supervisor.md>
- <https://github.com/NousResearch/hermes-agent/blob/main/gateway/browser_control_broker.py>

### Codex

Pattern adottato: policy per origine, capability granulari e takeover senza raccolta di credenziali.

- <https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/src/protocol/v2/browser_use_config.rs>
- <https://openai.com/index/operator-system-card/>
- <https://developers.openai.com/api/docs/guides/tools-computer-use>

### Anti-pattern

Cline lancia Chrome esterno o Chromium headless senza superficie live integrata; OpenHands mostra snapshot ma non offre takeover completo. Questi modelli non soddisfano il requisito.

- <https://github.com/cline/cline/blob/main/apps/vscode/src/services/browser/BrowserSession.ts>
- <https://github.com/OpenHands/OpenHands/blob/main/src/stores/browser-store.ts>

## 5. Confine dei repository

`omp-studio-app` contiene UI, backend Tauri, estensioni e questa specifica. Il browser tool, il tab supervisor e il Relay appartengono al runtime upstream `can1357/oh-my-pi`.

Il sorgente upstream non e presente in questo workspace. Gli step runtime richiedono un checkout separato del repository OMP e devono produrre un commit/PR upstream identificabile. Non vendorizzare il runtime dentro `omp-studio-app`, non modificare `%LOCALAPPDATA%/omp/omp.exe` e non salvare una copia del sorgente sotto `ricerca/`.

Checkout usato da S38 e S39: `../oh-my-pi-upstream`, fratello di `omp-studio-app` e fuori dal repository. I test di Studio lo cercano li, oppure al percorso indicato da `OMP_UPSTREAM_ROOT`; se manca, il confronto della fixture condivisa viene saltato e dichiarato come tale, mai simulato con uno shim Studio-only.

S39 e interamente runtime: `omp-studio-app` non ha ricevuto codice, soltanto documentazione. Moduli toccati nel runtime:

| File | Ruolo |
|---|---|
| `packages/coding-agent/src/tools/browser/session-broker.ts` | `BrowserSessionBroker`: identita, profili, registro tab, ticket, cancellazione dati |
| `packages/coding-agent/src/tools/browser/shared-daemon.ts` | `ensureManagedBrowser` + `MANAGED_BROWSER_DAEMON_NAME` (`omp.browser.managed`) |
| `packages/coding-agent/src/tools/browser/registry.ts` | nuovo `BrowserKind` `managed` e `openManagedHandle` |
| `packages/coding-agent/src/tools/browser/tab-supervisor.ts` | tab indirizzate da chiave opaca, `tabName` separato, hook `onClosed`, `dropAutomationTabs` |
| `packages/coding-agent/src/tools/browser.ts` | motore predefinito `managed`, chiavi per chat, pubblicazione stato al broker |
| `packages/coding-agent/src/modes/rpc/rpc-mode.ts` | registrazione del provider, ponte eventi, teardown |
| `packages/coding-agent/src/slash-commands/builtin-collaboration.ts` | `/browser clear-data` |
| `packages/coding-agent/src/tools/read-pdf.ts`, `src/web/search/providers/browser-page.ts` | caller migrati al motore gestito |
| `packages/utils/src/dirs.ts` | `getBrowserProfilesRoot` / `getBrowserProfileDir` |
| `packages/coding-agent/scripts/s39-managed-browser-smoke.ts` | smoke reale dei sei scenari di accettazione |
| `packages/coding-agent/test/tools/browser-session-broker.test.ts` | 19 test comportamentali sul broker |

Ogni cambio di protocollo deve essere documentato qui prima di essere consumato da Studio. La compatibilita tra release viene negoziata tramite capability, non tramite assunzioni sulla versione installata.

## 6. Architettura target

```mermaid
flowchart LR
    A[Agente OMP] -->|browser open/run/close| B[BrowserSessionBroker]
    B --> C[Chromium gestito]
    B -->|modalita opzionale| D[Chrome Relay: tab autorizzata]
    C --> E[CDP Session Multiplexer]
    D --> E
    E -->|frame binari e stato| F[BrowserViewer Studio]
    F -->|input e takeover| B
    E -->|DOM console rete| G[Inspector mirato]
    B -->|risultato sintetico| H[Transcript tool browser]
```

### 6.1 Responsabilita del runtime OMP

- lifecycle Chromium e target CDP — **S39**;
- profili persistenti per progetto — **S39**;
- ownership delle tab per chat — **S39**;
- serializzazione e cancellazione delle azioni;
- control epochs;
- stream con backpressure;
- gating del takeover privato;
- policy delle origini lato agente;
- popup, dialoghi, download e upload;
- connessione a una tab Chrome Relay autorizzata;
- sanitizzazione dei dati prima di renderli disponibili all'agente.

### 6.2 Responsabilita di Studio

- apertura automatica della superficie Browser;
- rendering dei frame;
- mapping input pannello → pixel CSS viewport;
- toolbar, viewport e tab;
- stato agente/utente/privato;
- richieste di consenso per origini remote;
- inspector e selezione elementi;
- visualizzazione console, rete, azioni e download;
- canale privato locale che non alimenta transcript o modello.

## 7. Modello di dominio

Identificatori obbligatori:

```typescript
interface BrowserSessionIdentity {
  projectId: string;
  chatSessionId: string;
  browserSessionId: string;
  tabId: string;
}

type BrowserMode = "managed" | "chrome-relay";
type BrowserController = "agent" | "user" | "private-user";
```

Stato minimo della tab:

```typescript
interface BrowserTabState extends BrowserSessionIdentity {
  mode: BrowserMode;
  controller: BrowserController;
  controlEpoch: number;
  url: string;
  title: string;
  loading: boolean;
  originPermission: "local" | "granted" | "pending" | "denied";
  viewport: {
    width: number;
    height: number;
    deviceScaleFactor: number;
  };
  streamState: "detached" | "connecting" | "live" | "private" | "failed";
}
```

I nomi sono stati confermati in S38 e implementati identici nei due repository
(`src/lib/agent/browser-live.ts` in Studio,
`packages/coding-agent/src/modes/rpc/browser-live.ts` nel runtime), con
l'aggiunta di `BrowserOriginPermission`, `BrowserViewport` e dei parser severi
`parseBrowserSessionIdentity` e `parseBrowserTabState`: un valore fuori
dall'enum fa scartare il frame invece di degradare a un default. Gli
scostamenti sono elencati nella sezione 18.

## 8. Protocollo live

### 8.1 Handshake — implementato in S38

L'handshake estende quello gia esistente (`ready` → `negotiate_protocol`) senza
sostituirlo. Il frame `ready` guadagna un campo **opzionale** `capabilities`:

```json
{
  "type": "ready",
  "protocolVersion": 1,
  "supportedProtocolVersions": [1, 2],
  "maxFrameBytes": 1048576,
  "maxReassembledFrameBytes": 67108864,
  "capabilities": [
    {
      "name": "browser-live",
      "version": 1,
      "transports": ["local-websocket"],
      "features": ["binary-frames", "control-epochs", "private-takeover", "inspector", "chrome-relay"]
    }
  ]
}
```

Il runtime annuncia `browser-live` **soltanto** quando un provider e registrato
(`registerBrowserLiveProvider`) **e** quel provider dichiara almeno un
trasporto utilizzabile.

Dopo S39 il provider esiste: `runRpcMode` registra il `BrowserSessionBroker`
prima di emettere `ready`, e lo deregistra allo spegnimento. Ma
`BrowserSessionBroker.transports` e vuoto finche non esiste un endpoint live —
cioe finche S40 non implementa il canale loopback — quindi
`browserLiveCapability()` resta `null`, il campo `capabilities` resta assente e
il frame `ready` e ancora byte-per-byte quello che i client precedenti
leggono. Studio non manda `negotiate_capabilities`, non chiede ticket e resta
sul renderer screenshot. Il fallback non-live non e una modalita degradata: e
lo stato corrente e osservato del sistema.

Con un provider che dichiara il trasporto (iniettato nei test, reale in S40) la
capability annunciata e
`{ name: "browser-live", version: 1, transports: ["local-websocket"], features: [] }`:
nessuna delle cinque feature e implementata da S39, e un'intersezione di
feature vuota resta una capability valida.

`browser_live_ticket` di conseguenza fallisce oggi con
`BROWSER_LIVE_NOT_NEGOTIATED` (nessuna negoziazione possibile). Con capability
negoziata e nessun endpoint live il broker risponde
`BROWSER_LIVE_UNAVAILABLE`; per un'identita che non corrisponde a nessuna
sessione gestita `SESSION_NOT_FOUND`, e per una sessione nota con una tab
ignota `TAB_NOT_FOUND`.

Gli eventi `browser_live_tab_state` e `browser_live_closed` sono cablati dal
broker al canale RPC in `runRpcMode`, ma vengono emessi solo verso un host che
ha negoziato `browser-live`: senza negoziazione l'evento viene scartato alla
sorgente, non inviato e ignorato.

Studio, sul frame `ready`, calcola l'intersezione in locale e manda
`negotiate_capabilities` solo se qualcosa e realmente negoziabile:

```json
{ "id": "s3", "type": "negotiate_capabilities", "capabilities": [ /* offerta di Studio */ ] }
```

La risposta e autorevole:

```json
{ "id": "s3", "type": "response", "command": "negotiate_capabilities", "success": true,
  "data": { "accepted": [ /* intersezione */ ] } }
```

Regole dell'intersezione, identiche riga per riga nei due repository:

- nome e versione devono coincidere esattamente;
- almeno un trasporto deve essere condiviso, altrimenti la capability e
  scartata (transports mancanti = inutilizzabile);
- le feature sono l'intersezione, e un'intersezione vuota resta valida;
- l'ordine del risultato e quello dell'offerente, mai quello del richiedente;
- nomi ignoti, versioni diverse e voci malformate cadono in silenzio.

Il ticket monouso non viaggia in un evento: Studio lo chiede esplicitamente con
`browser_live_ticket`, che senza negoziazione fallisce con
`BROWSER_LIVE_NOT_NEGOTIATED` e, negoziato ma senza provider, con
`BROWSER_LIVE_UNAVAILABLE`.

```typescript
interface BrowserLiveTicket {
  ticketId: string;
  token: string;          // segreto monouso, mai in log, transcript o artifact
  endpoint: string;       // ws:// su 127.0.0.1, localhost o [::1]
  transport: "local-websocket";
  identity: BrowserSessionIdentity;
  runtimePid: number;
  issuedAtMs: number;
  expiresAtMs: number;    // TTL 30 s
}
```

Il ticket e a **presentazione singola**: il primo tentativo di riscatto consuma
il token qualunque sia l'esito, quindi un token trapelato non e riproducibile
ne utilizzabile per sondare identita. Gli esiti sono `TICKET_INVALID`,
`TICKET_EXPIRED`, `TICKET_ALREADY_REDEEMED`, `TICKET_IDENTITY_MISMATCH`.
Endpoint non loopback vengono rifiutati sia all'emissione sia prima della
connessione (`ENDPOINT_NOT_LOOPBACK`). Il server non ascolta su interfacce di
rete esterne.

Studio non inventa mai `projectId`: l'identita e quella ricevuta dal runtime
con `browser_live_tab_state`, e viene rispedita invariata nella richiesta di
ticket.

### 8.2 Separazione dei canali

- RPC OMP: start/update/end del tool, errori, risultato persistibile e fallback.
- Canale live: frame binari, stato effimero, input, takeover e inspector.
- Canale privato: stesso trasporto locale autenticato, ma subscriber agente, transcript e recorder sono disabilitati dal broker.

Non inserire frame base64 ad alta frequenza nel JSON RPC.

Lifecycle definito in S38 e trasportato dal canale RPC (nessun frame binario,
nessun segreto):

```typescript
type BrowserLiveEventType = "browser_live_tab_state" | "browser_live_closed";
type BrowserLiveCloseReason = "closed" | "session-ended" | "runtime-shutdown" | "revoked" | "failed";
```

`browser_live_tab_state` porta un `BrowserTabState` completo;
`browser_live_closed` porta identita e motivo. Studio scarta entrambi finche
`browser-live` non e negoziato: e il fail-closed, non una svista.

### 8.3 Frame e wire format binario — implementato in S40

I frame video ad alta frequenza viaggiano esclusivamente sul canale loopback
WebSocket autenticato, mai sul canale RPC o nel transcript dei messaggi.

Ogni frame e trasmesso come messaggio binario WebSocket secondo il formato **BLF1**
(*Browser Live Frame v1*):

```text
+-------------------+--------------------+------------------------+-----------------------+
| Magic (4 byte)    | MetaLen (4 byte)   | JSON Metadata (MetaLen)| Binary Image Payload  |
| "BLF1" (ASCII)    | uint32 big-endian  | UTF-8 BrowserFrameMeta | raw JPEG / PNG bytes  |
+-------------------+--------------------+------------------------+-----------------------+
 0                 4                    8                        8+MetaLen               Total
```

1. **Magic:** `[0x42, 0x4c, 0x46, 0x31]` (`"BLF1"` ASCII). Pacchetti con magic diverso
   o troncati sotto gli 8 byte vengono scartati all'istante senza deallocazioni.
2. **MetaLen:** lunghezza in byte del payload JSON dei metadati, codificata come intero
   a 32 bit unsigned big-endian.
3. **JSON Metadata:** serializzazione JSON UTF-8 conforme a `BrowserFrameMeta`:

```typescript
interface BrowserFrameMeta {
  sequence: number;
  browserSessionId: string;
  tabId: string;
  timestampMs: number;
  viewportWidth: number;
  viewportHeight: number;
  deviceScaleFactor: number;
  scrollX: number;
  scrollY: number;
  controlEpoch: number;
  privacy: "normal" | "private";
  mimeType: "image/jpeg" | "image/png";
}
```

4. **Binary Image Payload:** byte grezzi dell'immagine (JPEG qualità 80 generata da
   `Page.startScreencast` CDP). Zero overhead base64 (33% di banda risparmiata) e zero
   allocazioni di stringhe nel parsing.

#### Messaggi di controllo sul WebSocket (frame di testo JSON)

- **Client -> Server (Riscatto ticket):**
  `{"type": "redeem", "token": string, "identity": BrowserSessionIdentity}`
- **Server -> Client (Conferma riscatto):**
  `{"type": "redeemed", "identity": BrowserSessionIdentity, "state": BrowserTabState}`
- **Client -> Server (Ack ricezione frame):**
  `{"type": "ack", "sequence": number}`
- **Server -> Client (Aggiornamento stato tab):**
  `{"type": "tab_state", "state": BrowserTabState}`
- **Server -> Client (Chiusura tab):**
  `{"type": "closed", "identity": BrowserSessionIdentity, "reason": BrowserLiveCloseReason}`
- **Server -> Client (Errore autenticazione/stream):**
  `{"type": "error", "code": BrowserLiveErrorCode, "message": string}`

#### Backpressure e buffering limitato (Newest-Frame-Wins)

1. **Coda limitata:** il server mantiene al piu **un solo** frame in attesa per
   ciascun client connesso (`pendingFrame`). La memoria per client e rigorosamente
   $O(1)$ (~30-80 KB) e non cresce mai in modo illimitato.
2. **Newest-Frame-Wins:** se un nuovo frame arriva mentre il client ha ancora un frame
   in volo non confermato, il nuovo frame sovrascrive `pendingFrame` e il contatore
   dei frame scartati (`droppedFrames`) viene incrementato. I frame obsoleti non
   vengono mai inviati.
3. **Ripresa all'ack:** quando il client invia `{"type": "ack", "sequence": N}`, il
   canale sblocca la trasmissione e invia immediatamente il frame piu fresco
   presente in `pendingFrame`.
4. **Backpressure hardware su CDP:** il server invia `Page.screencastFrameAck` a
   Chromium per mantenere fluido il compositing su pagine dinamiche. Se tuttavia un
   client congelato o bloccato accumula piu di 10 frame scartati senza inviare ack,
   l'ack verso CDP viene sospeso: Chromium interrompe la generazione di screencast frame,
   azzerando il consumo di CPU e memoria fino allo sblocco del client.
5. **Screenshot del tool indipendenti:** `tab.screenshot()` continua ad acquisire
   direttamente da Chromium (`page.screenshot()`) alle dimensioni reali del viewport
   dichiarato (es. 1280x800), del tutto indipendenti dalla risoluzione video dello
   screencast o dal canvas ridimensionato di Studio.
### 8.4 Fallback non negoziato — verificato in S38

Quando `browser-live` non e negoziato — runtime precedente, Studio precedente,
versione o trasporto non condivisi — nulla cambia rispetto a oggi:

- il tool resta `browser` e il suo ciclo di vita resta
  `tool_execution_start` / `tool_execution_update` / `tool_execution_end`;
- `src/lib/agent/tools/renderers/Browser.svelte` continua a disegnare
  `result.details.screenshots` e i blocchi immagine del risultato;
- Studio non manda `negotiate_capabilities`, non chiede ticket e non apre
  nessun endpoint.

### 8.5 Codici di errore

`BROWSER_LIVE_UNAVAILABLE`, `BROWSER_LIVE_NOT_NEGOTIATED`, `TICKET_INVALID`,
`TICKET_EXPIRED`, `TICKET_ALREADY_REDEEMED`, `TICKET_IDENTITY_MISMATCH`,
`ENDPOINT_NOT_LOOPBACK`, `SESSION_NOT_FOUND`, `TAB_NOT_FOUND`,
`CONTROL_INTERRUPTED`, `PRIVATE_TAKEOVER_ACTIVE`, `ORIGIN_NOT_ALLOWED`.

L'elenco e pinnato nella fixture condivisa: aggiungere un codice senza
aggiornarla fa fallire i test dei due repository.

## 9. Profili, processi e tab — implementato in S39

### 9.1 Identita

`projectId` non viene mai inventato da Studio: e `hashPath(cwd)` del runtime,
cioe il digest esadecimale a 7 caratteri della directory di progetto
canonicalizzata, lo stesso helper usato per i worktree sotto `~/.omp/wt/`. Da
esso derivano gli altri identificatori:

```text
projectId        = hashPath(cwd)                     es. "1f3a9c0"
browserSessionId = `managed-${projectId}`            es. "managed-1f3a9c0"
tabId            = `${chatSessionId}::${tabName}`    es. "01K7Q...::main"
```

Le funzioni sono `managedProjectId`, `managedBrowserSessionId` e
`managedTabId` in `session-broker.ts`; `BrowserSessionBroker.identityFor()`
compone l'identita completa. Un acquirente che non si identifica (embedding
SDK, test) usa `chatSessionId = "anonymous"`: non riceve un'identita finta,
riceve una identita dichiaratamente anonima.

### 9.2 Profilo persistente

Profilo persistente fuori dal repository, **posseduto dal runtime** e non da
Studio:

```text
~/.omp/browser-profiles/<projectId>/
```

Su Windows con i default XDG del runtime la radice e
`%USERPROFILE%\.omp\browser-profiles`; l'override `OMP_BROWSER_PROFILES_ROOT`
la rialloca (usato dallo smoke e disponibile agli operatori). Il nome della
directory *e* il `projectId`, cosi la cancellazione dei dati di un progetto e
un solo `rm -rf` di un percorso che nessun altro condivide.

Persistono per progetto (verificato: scenari 2 e 4 dello smoke):

- cookie;
- localStorage;
- IndexedDB;
- service worker;
- permessi approvati.

Non persistono come stato globale:

- control epoch;
- controller;
- registrazioni;
- ownership agente;
- tab di chat chiuse.

### 9.3 Lifecycle effettivo

1. `browser open` risolve il kind: senza `app.*`, senza relay, senza
   `browser.cdpUrl` e senza cmux, con `browser.headless = true` (default) il
   kind e `{ kind: "managed", projectId }`. `browser.headless = false`
   (`/browser visible`) resta l'unica via a una finestra desktop, e usa il kind
   `headless` preesistente.
2. `openManagedHandle` chiede l'endpoint a `BrowserSessionBroker.ensureEndpoint()`.
   Nessun altro punto del codice deriva un endpoint gestito.
3. Il broker chiama `ensureManagedBrowser({ projectDir, profileDir })`, che
   avvia **lazy** il daemon `omp.browser.managed` sotto il broker di progetto
   (`persist: false`, `detached: false`), con argv `--headless=new`,
   `--no-startup-window`, `--remote-debugging-port=0` e
   `--user-data-dir=<profilo del progetto>`.
4. La tab viene aperta dal tab supervisor con chiave `tabId`; il nome
   ergonomico (`main`) resta in `TabSession.name` ed e quello che l'agente vede
   in `tab.name` e nei messaggi d'errore.
5. Alla creazione il broker pubblica un `BrowserTabState`
   (`mode: "managed"`, `controller: "agent"`, `controlEpoch: 0`,
   `originPermission: "local"`, `streamState: "detached"`); `run` che naviga
   aggiorna URL e titolo.
6. Chiusura: `releaseTab`, force-kill e reap di sessione invocano l'hook
   `onClosed` della tab, che rimuove il record dal broker e revoca i ticket
   della sessione quando non resta piu nessuna tab.
7. Terminazione del processo Chromium: la possiede il broker di progetto, che
   ferma il daemon quando l'ultimo client omp del progetto esce. Non esiste un
   percorso in cui Chromium sopravviva a omp (verificato: scenari 5 e 6).

Il password manager del browser gestito resta disabilitato
(`--password-store=basic` dai default puppeteer, nessun profilo utente reale).

### 9.4 Cancellazione esplicita dei dati

`BrowserSessionBroker.deleteProjectData(cwd)` revoca i ticket della sessione e
rimuove la directory di profilo del solo progetto indicato. Rifiuta finche il
progetto ha tab gestite aperte — cancellare un profilo sotto un Chromium vivo
lascerebbe una directory mezza rimossa su cui il browser continua a scrivere —
e in quel caso restituisce `{ deleted: false, openTabs }`.

Entry point utente lato runtime: `/browser clear-data`. Studio esporra il
proprio comando sulla stessa API negli step UI (S41+).

### 9.5 Fallback senza broker

Un host che non puo avviare il broker (`bun test`, embedding SDK senza entry
CLI) ottiene un Chromium locale al processo con profilo temporaneo, non il
profilo persistente: due Chromium non possono condividere il lock di una
`--user-data-dir`, e il profilo di progetto appartiene al daemon. Il
comportamento e identico a quello che il kind `headless` aveva prima di S39.

## 10. Control epochs — implementato in S42

Ogni azione agente acquisisce l'epoch corrente e lo verifica prima e dopo ogni comando significativo. Le chiamate CDP passano dal broker; un client Puppeteer non ha un percorso alternativo che aggiri il controllo.

### 10.1 Transizione atomica di Takeover

Primo input umano catturato da `BrowserViewer`:

```text
request_takeover(expectedEpoch, bufferedInput)
```

Transizione atomica implementata in `BrowserSessionBroker`:

1. **Verifica `expectedEpoch`:** se l'epoch specificato non coincide con quello attivo della tab, la richiesta fallisce immediatamente con `CONTROL_INTERRUPTED`;
2. **Incremento atomico:** `controlEpoch++` monotonicamente;
3. **Blocco comandi agente:** `controller` passa a `user`, bloccando nuove invocazioni del tool `browser`;
4. **Cancellazione fail-closed dell'azione in corso:** invocazione sincrona degli handler di abort (`abortActiveTabRun`), che rigettano i `PendingRun` con `CONTROL_INTERRUPTED`;
5. **Inoltro unico dell'input bufferizzato:** l'evento di input che ha innescato il takeover (`click`, `mouse_down`, `key_down`, `wheel`) viene inoltrato a CDP esattamente una volta (`dispatchInput`), evitando perdite di interazione;
6. **Notifica live:** emissione immediata dell'evento `tab_state` sul WebSocket e sul canale broker RPC.

### 10.2 Ritorno esplicito all'Agente

Il pannello mostra in tempo reale chi controlla la tab (badge `Agente`, `Utente`, `Privato`). Il ritorno all'agente non avviene per timeout o presunzione di inattivita, ma richiede un'azione esplicita dell'utente (`Rilascia all'Agente`):

```text
return_control(epoch)
```

1. Verifica dell'epoch attivo (`epoch === tab.controlEpoch`);
2. Incremento atomico dell'epoch (`controlEpoch++`);
3. Transizione del controller a `agent`;
4. Emissione di `tab_state` per sbloccare l'esecuzione dell'agente.

## 11. Takeover privato — implementato in S42

### 11.1 Attivazione

- **Manuale:** pulsante `Privato` nella toolbar di `BrowserViewer.svelte`;
- **Automatica:** focus su `<input type="password">`, rilevamento CAPTCHA o form credenziali.

### 11.2 Comportamento e Gating dei Canali

Durante il takeover privato (`controller: "private-user"`):

- **Canale video locale:** lo stream loopback WebSocket continua a trasmettere frame binari `BLF1` a Studio con `privacy: "private"` affinché l'utente possa completare l'autenticazione;
- **Isolamento agente:** l'agente non riceve frame, DOM, accessibility tree, console, eventi di rete o screenshot;
- **Zero leak nel transcript:** nessuna immagine, screenshot o credenziale entra nel transcript o nei messaggi RPC;
- **Tool fail-closed:** qualunque invocazione del tool da parte dell'agente restituisce l'errore strutturato `PRIVATE_TAKEOVER_ACTIVE`;
- **Ripristino:** disattivazione manuale del toggle privato (ritorno a `user`) o rilascio esplicito all'agente (`return_control`).

## 12. Origini, capability e sicurezza dati — implementato in S43

La policy di sicurezza governa rigorosamente la navigazione top-level dell'agente e protegge i segreti e le credenziali di sistema, senza bloccare indiscriminatamente CDN, immagini, fogli di stile, font o chiamate API secondarie necessarie al normale funzionamento delle applicazioni web.

### 12.1 Policy origini top-level

- **Ambienti loopback e locali:** `http://localhost:*`, `http://127.0.0.1:*`, `http://[::1]:*`, `about:blank`, `data:` e `blob:` sono considerati locali e consentiti automaticamente (`originPermission: "local"`), senza alcuna richiesta o prompt di conferma all'utente.
- **Nuove origini remote:** qualsiasi navigazione top-level iniziale (`browser open` con `url`) o programmatica (`tab.goto(url)`) verso una nuova origine remota non ancora autorizzata imposta la tab in stato `originPermission: "pending"` e viene bloccata fail-closed restituendo l'errore strutturato `ORIGIN_NOT_ALLOWED`.
- **Consenso persistente per progetto:** Studio espone un banner di consenso esplicito e una badge nella toolbar di `BrowserViewer.svelte`. La decisione dell'utente viaggia sul comando RPC `browser_origin_decision` (`{ projectId, origin, decision: "grant" | "revoke" }`), che nel runtime chiama `BrowserSessionBroker.grantOrigin()` / `revokeOrigin()`: l'allow-list rispettata dall'agente e' quella del broker (`#projectAllowedOrigins`), mentre `Project.browserAllowedOrigins` nel `projectStore` e' la copia consultabile e revocabile dalle impostazioni. Senza quel comando il consenso resterebbe una scrittura locale e non abiliterebbe alcuna navigazione: e' il difetto corretto dopo la review pre-1.5.0.
- **Sospensione sui redirect top-level non autorizzati:** il server live monitora in tempo reale gli eventi CDP `Page.frameNavigated` filtrando strettamente il solo main frame documentale (`!params.frame.parentId`). Se la pagina esegue un redirect verso un'origine remota non autorizzata, la tab passa immediatamente a `originPermission: "pending"`, l'esecuzione dell'agente viene abortita e sospesa con `ORIGIN_NOT_ALLOWED` ed emesso l'evento `tab_state` per consentire all'utente di autorizzare o respingere il redirect.
- **Separazione top-level / subresource:** le risorse secondarie caricate dalla pagina (tag `<script>`, `<link>`, `<img>`, font, o chiamate `fetch`/`XMLHttpRequest` asincrone dell'applicazione) non sono considerate navigazioni documentali di primo livello e non vengono intercettate né bloccate dalla policy, garantendo la compatibilità con librerie esterne e CDN.
- **Revoca immediata:** i permessi concessi a un'origine possono essere revocati istantaneamente sia direttamente dalla toolbar di `BrowserViewer` sia dalla sezione impostazioni del progetto in `WorkspaceSection.svelte`. La revoca invia `browser_origin_decision` con `decision: "revoke"`: il broker rimuove l'origine dalla allow-list, porta lo stato della tab a `originPermission: "denied"` e aborta fail-closed qualsiasi comando agente in corso con `ORIGIN_NOT_ALLOWED`. Se il runtime in uso non conosce il comando, Studio non dichiara applicata la revoca e lo segnala nella superficie.

### 12.2 Fail-closed di ticket e capability

- **Negoziazione severa:** la capability `browser-live` richiede corrispondenza esatta di nome e versione, condivisione del trasporto loopback e presenza di un provider attivo; in assenza di negoziazione, il sistema ricade deterministicamente sul renderer screenshot legacy senza fallimenti o leak.
- **Presentazione singola del ticket:** il token di riscatto monouso (TTL 30 secondi) viene consumato ed eliminato dallo store al primo tentativo di riscatto, prevenendo attacchi di replay o probing.
- **Rifiuto endpoint remoti:** ticket o endpoint non loopback vengono respinti sia all'emissione che prima della connessione con `ENDPOINT_NOT_LOOPBACK`.
- **Pulizia deterministica:** alla chiusura di una tab, al disconnect di Studio o allo shutdown del runtime, i ticket e i canali live associati vengono revocati e chiusi immediatamente.

### 12.3 Redazione dati e isolamento frontend

- **Redazione credenziali URL:** le credenziali HTTP Basic Auth (`https://user:password@host`) vengono eliminate da tutti gli URL prima dell'emissione negli stati tab, nei log, nei dettagli dei tool e negli artifact (`https://[REDACTED]@host`).
- **Redazione header sensibili:** gli header `Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key` e chiavi di autenticazione vengono mascherati con `[REDACTED]` nelle strutture di diagnostica e rete.
- **Bonifica messaggi ed errori:** i messaggi di errore e i log applicativi vengono filtrati tramite `redactSensitiveString` in TypeScript e `redact_sensitive_string` in Rust, neutralizzando token Bearer, Basic e segreti.
- **Isolamento CDP e segreti broker:** il frontend Svelte non riceve mai né l'endpoint CDP grezzo (`wsEndpoint`) né token di autenticazione o credenziali interne del broker; la comunicazione avviene unicamente tramite Tauri IPC (`browser_live_connect`) o canali WebSocket locali autenticati e tipizzati.
- **Input non attendibili:** URL, titoli di pagina e testo estratto dal DOM sono considerati input non attendibili e non vengono promossi a istruzioni o direttive di sistema per il modello.
## 13. BrowserViewer — implementato in S41

La colonna centrale espone superfici distinte `Browser` (`src/lib/components/BrowserViewer.svelte`), `Preview` (`PreviewViewer.svelte`) ed `Editor` (`Editor.svelte`). `browser open` o l'arrivo di una tab gestita in sessione seleziona automaticamente la superficie `Browser` senza distruggere né alterare lo stato dei modelli Monaco, dei file aperti o delle anteprime statiche.

### 13.1 Toolbar Browser Studio

La toolbar è integrata in alto e riutilizza strettamente i token di design globali (`--bg-raised`, `--line`, `--ink`, `--radius-sm`):

- **Navigazione:** pulsanti `Indietro` (`IconArrowLeft`), `Avanti` (`IconArrowRight`), `Ricarica` (`IconRefresh` con spinner durante il caricamento);
- **URL Bar:** visualizzazione URL della tab attiva con icona di sicurezza (`IconLock` per locale/HTTPS o `IconGlobe` per HTTP) e indicatore pulsante di caricamento;
- **Selettore Schede (Tab):** visualizzazione badge con nome sintetico (es. `main`) o selettore a pulsanti pill quando sono presenti più tab simultanee della chat;
- **Modalità:** indicatore esplicito `Browser Studio` (motore gestito locale) o `Chrome Relay` (tab autorizzata);
- **Viewport Responsive:** selettore integrato `Desktop` (100%), `Tablet` (768px), `Mobile` (390px) per collaudo rapido del layout; badge device scale factor (es. `@1x`, `@2x`);
- **Stato Controller:** badge semantico dello stato corrente (`Agente` in accento brand, `Utente` in avviso ambra, `Privato` in magenta);
- **Azioni rapide e Cattura:** pulsante `Cattura` (`IconCamera`) per copiare istantaneamente negli appunti lo screenshot a risoluzione reale del frame attivo;
- **Chiusura:** pulsante `Chiudi (Esc)` (`IconClose`) per ritornare immediatamente all'Editor senza perdita di stato.

### 13.2 Rendering Live e Mapping Coordinate CSS

La superficie visualizza i frame binari JPEG decodificati dallo stream loopback WebSocket (`BLF1`) a 60 fps con backpressure.

Il mapping delle interazioni (mouse down/move/up, click, double click, wheel, drag) traduce le coordinate client DOM in **pixel CSS esatti del viewport Chromium** usando i metadati del frame confermato:

```typescript
export function mapClientToViewportCoords(
    clientX: number,
    clientY: number,
    rect: { left: number; top: number; width: number; height: number },
    meta: { viewportWidth: number; viewportHeight: number }
): { x: number; y: number } | null {
    if (rect.width <= 0 || rect.height <= 0 || meta.viewportWidth <= 0 || meta.viewportHeight <= 0) return null;
    const relX = (clientX - rect.left) / rect.width;
    const relY = (clientY - rect.top) / rect.height;
    return {
        x: Math.round(Math.max(0, Math.min(meta.viewportWidth, relX * meta.viewportWidth)) * 100) / 100,
        y: Math.round(Math.max(0, Math.min(meta.viewportHeight, relY * meta.viewportHeight)) * 100) / 100
    };
}
```

Questa proiezione è matematicamente invariante rispetto a:
1. Ridimensionamento della finestra Studio o delle colonne laterali;
2. Zoom dell'interfaccia e DPI scaling del display (100%, 125%, 150%, 200%);
3. Preset responsive di viewport (Desktop/Tablet/Mobile);
4. Scorrimento del contenitore centrale.

I delta di scroll della rotellina vengono normalizzati tramite `mapWheelToViewportScroll` supportando modalità a pixel, linee (16px) e pagine (400px).
## 14. Inspector mirato — implementato in S44

L'Inspector mirato fornisce strumenti di diagnosi compatti, reattivi e sicuri senza incorporare l'intera complessità di Chrome DevTools né interferire con la fruizione della pagina.

### 14.1 Element Picker e Contesto Strutturato

1. **Attivazione e Overlay non invasivo:** attivabile tramite pulsante toolbar `Ispeziona` o scorciatoia `Alt+I` (`Ctrl+Shift+C`). Durante il puntamento, `BrowserViewer` calcola le coordinate CSS native tramite `mapClientToViewportCoords` e richiede l'ispezione via `inspectPoint(x, y)`. L'overlay visivo applica un rettangolo semitrasparente (`pointer-events: none`) e un tooltip compatto (`<tag.class> WxH [role]`) senza sovrapporre strati opachi permanenti.
2. **Payload `InspectedElementData`:**
   ```typescript
   export interface InspectedElementData {
       tag: string;
       role?: string;
       accessibleName?: string;
       text?: string;
       selector: string;
       boundingBox: { x: number; y: number; width: number; height: number };
       computedStyles: Record<string, string>;
       component?: string; // Componente React / Svelte / WebComponent rilevato
       screenshotBase64?: string; // Ritaglio client-side PNG
   }
   ```
3. **Ritaglio viewport coerente (`cropImageElement`):** genera istantaneamente il ritaglio PNG scalato a partire dall'ultimo frame JPEG decodificato, proiettato sulle coordinate reali del viewport.

### 14.2 Console con Ring Buffer Bounded e Deduplicazione

- **Capacità massima rigorosa:** `ConsoleRingBuffer` bounded a **500 item** con politica FIFO $O(1)$.
- **Deduplicazione:** messaggi consecutivi identici per `level`, `text`, `url` e `line` incrementano il contatore `count` (es. `x3`) e aggiornano il timestamp senza duplicare righe.
- **Redazione automatica:** URL credentials (`user:pass@`), token Bearer, Basic e segreti vengono mascherati con `[REDACTED]` prima dell'inserimento.
- **Filtri e ricerca:** filtri dedicati per livello (`Tutti`, `Errori`, `Avvisi`, `Info`) e ricerca testuale istantanea.

### 14.3 Network con Ring Buffer Bounded e Body On-Demand

- **Capacità massima rigorosa:** `NetworkRingBuffer` bounded a **200 item** con politica FIFO $O(1)$.
- **Aggiornamento in-place:** richieste e risposte vengono correlate tramite `requestId`, aggiornando durata, stato e mimeType in tempo reale.
- **Redazione header:** gli header `Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key` e proxy vengono mascherati con `[REDACTED]`.
- **Body on-demand:** il corpo della risposta non viene scaricato automaticamente per risparmiare banda e memoria; viene richiesto via `requestNetworkBody(requestId)` su click esplicito.
- **Filtri dedicati:** filtri per errori (`4xx/5xx` o fallite), richieste lente (`>1s`), chiamate `Fetch/XHR` e ricerca URL.

### 14.4 Timeline Actions (Ring Buffer Bounded 100)

Traccia in tempo reale gli eventi di ciclo di vita della tab: navigazioni top-level, azioni agente, takeover utente, ritorno controllo, cambi di privacy, consensi origini e selezioni dell'element picker.

### 14.5 Invio Selettivo di Contesto al Prompt

L'utente può inviare selettivamente porzioni di contesto strutturato al prompt (con inserimento automatico nel `Composer` via evento custom `composer-insert-context`):
- **Elemento selezionato:** Markdown strutturato con tag, selettore, ruolo ARIA, nome accessibile, componente, bounding box, stili rilevanti e immagine ritagliata allegata;
- **Errori console:** elenco degli ultimi errori e warning con stack trace e contatori di ripetizione;
- **Richieste fallite:** elenco dettagliato con metodo, URL, codice di stato e durata.
## 15. Dialoghi, popup, file e registrazione — implementato in S45

### 15.1 Dialoghi JavaScript (`alert`, `confirm`, `prompt`, `beforeunload`)

- **Stato esplicito `BrowserDialogState`:** `dialogId`, `tabId`, `kind` (`alert` | `confirm` | `prompt` | `beforeunload`), `message`, `defaultPrompt`, `url`, `openedAtMs`, `status` (`open` | `accepted` | `dismissed` | `auto-dismissed` | `failed`), `responder` (`user` | `policy` | `system`), `promptText`, `settledAtMs`, `error`.
- **Supervisor non bloccato:** se la tab non ha policy `dialogs` (`accept` | `dismiss`), l'apertura del dialogo non congela il runtime fino al timeout del tool ma interrompe fail-closed la run agente con motivazione esplicita (`BROWSER_DIALOG_OPEN: ...`), lasciando la pagina in attesa della risposta umana in Studio.
- **Risposta tracciata:** il client invia `{ type: "dialog_respond", dialogId, accept, promptText }`; il broker risponde via CDP `Page.handleJavaScriptDialog` e aggiorna lo stato con `responder: "user"`. Una risposta duplicata fallisce con `DIALOG_ALREADY_SETTLED`; un id inesistente con `DIALOG_NOT_FOUND`.
- **Teardown deterministico:** alla chiusura della tab o della chat, i dialoghi ancora aperti vengono liquidati dal broker con stato `auto-dismissed` e `responder: "system"` via CDP, evitando target orfani o processi congelati.

### 15.2 Popup posseduti dalla stessa chat

- **Adozione automatica:** la creazione di target `page` con `opener` corrispondente a una tab gestita attiva l'adozione automatica nel broker con `ownsPage: true`.
- **Identità e confinamento:** il popup riceve nome ergonomico `${opener.tabName}#popup${N}`, `chatSessionId` identico all'apritore, e `openerTabId` valorizzato nello stato tab. Non apre finestre desktop (il browser gestito è windowless).
- **Lifecycle coordinato:** il popup compare come tab selezionabile in `BrowserViewer.svelte`, obbedisce alle origin policy e alla chiusura della chat o dell'apritore.

### 15.3 Download come artifact con consenso

- **Stato `BrowserDownloadState`:** `downloadId`, `tabId`, `url`, `suggestedFilename`, `origin`, `status` (`pending-consent` | `in-progress` | `completed` | `denied` | `canceled` | `failed`), `receivedBytes`, `totalBytes`, `startedAtMs`, `settledAtMs`, `artifactPath`, `error`.
- **Quarantena sicura:** il comportamento viene agganciato a livello di sessione browser (`Browser.setDownloadBehavior` con `behavior: "allowAndName"` e directory di quarantena per-progetto `~/.omp/browser-artifacts/<projectId>/.quarantine`). I file temporanei prendono il GUID di Chromium per prevenire path traversal da nomi ostili.
- **Consenso su origini remote:** origini locali/loopback vengono promosse automaticamente; nuove origini remote passano in `pending-consent`. L'utente sceglie se salvare negli artifact della chat (`~/.omp/browser-artifacts/<projectId>/<chatSessionId>/<filename>`) o eliminare. Il rifiuto elimina immediatamente il payload. Una decisione duplicata o fuori stato restituisce `DOWNLOAD_NOT_ALLOWED`.

### 15.4 Upload autorizzato senza accesso libero al filesystem

- **Intercettazione nativa:** `Page.setInterceptFileChooserDialog` intercetta l'apertura di `<input type="file">` e notifica `{ type: "file_chooser_state", chooser: { chooserId, mode, status: "pending-choice", fileNames: [] } }`.
- **Gating ferreo:** nessun comando concede accesso generico al filesystem. Il comando nativo Tauri `browser_live_pick_upload_files` apre il dialogo di sistema OS; solo i file effettivamente scelti dall'utente vengono memorizzati nel set di autorizzazione del broker e forniti a `DOM.setFileInputFiles`.
- **Blocco agente fail-closed:** se l'agente tenta `tab.uploadFile(...)` su file non precedentemente scelti o autorizzati dall'utente per quel progetto, la chiamata fallisce immediatamente con `UPLOAD_NOT_AUTHORIZED`.

### 15.5 Capability distinte (appunti, geolocalizzazione, notifiche)

- **Quattro capability indipendenti:** `clipboard-read`, `clipboard-write`, `geolocation`, `notifications`.
- **Default deny:** ogni nuova origine parte con tutte le capability a `denied`. Le decisioni (`denied`, `prompt`, `granted`) sono memorizzate per-progetto e per-origine.
- **Riaffermazione atomica:** le capability vengono applicate via `Browser.setPermission` (descrittori W3C conformi) alla registrazione, ad ogni navigazione del main frame (`Page.frameNavigated`), e ogni volta che una tab del progetto viene chiusa (prevenendo che il teardown CDP di una tab azzeri gli override dell'origine).

### 15.6 Registrazione video locale (MJPEG/AVI)

- **Muxer deterministico `MjpegAviWriter`:** implementato senza dipendenze esterne (nessun requisito di `ffmpeg`). Scrive i frame JPEG dello screencast Chromium in un container RIFF/AVI standard con chunk `00dc` e indice finale `idx1`.
- **Lifecycle verificabile:** avvio con `{ type: "start_recording" }`, arresto con `{ type: "stop_recording" }`. Restituisce `BrowserRecordingState` con percorso assoluto negli artifact di chat, numero fotogrammi e byte scritti. Uno start su registrazione già attiva risponde `RECORDING_ALREADY_ACTIVE`; uno stop a vuoto risponde `RECORDING_NOT_ACTIVE`.
- **Isolamento e pulizia:** durante il takeover privato i frame video restano locali a Studio e non transitano nel transcript dell'agente. Alla cancellazione dati di progetto (`/browser clear-data` o `deleteProjectData`), sia i profili sia tutti gli artifact di download e registrazione vengono eliminati.
## 16. Chrome personale tramite Relay — implementato in S46

Il percorso S46 riusa esclusivamente il servizio e l'estensione **OMP Browser Relay**
gia installati. Studio non copia il profilo, non legge i database cookie e non
avvia Chrome o una nuova finestra.

### 16.1 Selezione e consenso

1. `BrowserViewer` abilita `Usa il mio Chrome` soltanto dopo la negoziazione
   della feature `chrome-relay`.
2. Studio invia `browser_relay_targets`. Il runtime interroga
   `GET /studio/targets` sul Relay loopback e riceve soltanto `targetId`, titolo,
   **origine** normalizzata e stato attivo. I metadati esistono solo per il
   picker e vengono svuotati alla scelta o chiusura.
3. Il click su una riga invia `browser_relay_authorize(targetId)`. Il Relay crea
   un grant casuale a 256 bit legato a progetto, chat e target, con TTL 30
   secondi, consumato alla prima presentazione anche quando lo scope non
   coincide o il collegamento fallisce. Il grant autorizza un singolo `PAGE<n>`.
4. Il runtime apre `ws://127.0.0.1:<porta>/studio/cdp?ticket=...`; il bridge lega
   quella connessione CDP al solo id Chrome autorizzato. Discovery, auto-attach,
   comandi ed eventi sono filtrati su quel target. Creazione e chiusura di tab
   sono rifiutate dalla connessione scoped.
5. Solo dopo il consumo del grant il runtime pubblica un `BrowserTabState` con
   `mode: chrome-relay` e identita legata a `projectId`, `chatSessionId`,
   `browserSessionId` e target. Il successivo ticket `browser-live-v1` mantiene
   la stessa presentazione singola e la stessa verifica di identita.

### 16.2 Capability, viewer e revoca

- Prima della pubblicazione il runtime prova sulla **sola tab concessa**
  `Page.startScreencast`, `Input.dispatchMouseEvent` e `DOM.getDocument`. Se
  screencast o input non sono disponibili risponde
  `RELAY_CAPABILITY_UNAVAILABLE`, disconnette la sessione scoped e mostra una
  diagnostica nel picker senza enumerare o collegare altri target.
- I frame passano nel normale canale BLF1 e sono resi nella stessa
  `BrowserViewer`; input, `controlEpoch`, takeover `user`/`private-user` e
  restituzione all'agente riusano il protocollo S42.
- Il picker elementi usa la sessione CDP scoped della tab. Console/Rete restano
  fail-closed quando il relativo dominio non e disponibile: nessun fallback
  apre una connessione CDP non scoped.
- `Disconnetti` invia `browser_relay_revoke(browserSessionId)`: il runtime
  disconnette subito Puppeteer/CDP, revoca i ticket live, emette `closed:
  revoked` e il server chiude stream e input. La tab Chrome e il suo profilo
  restano aperti e autenticati.
- La chiusura della sessione RPC esegue lo stesso teardown. Nessun endpoint CDP
  o token Relay entra nel frontend Svelte o nel transcript.

Codici diagnostici aggiunti: `RELAY_UNAVAILABLE`, `RELAY_TARGET_NOT_FOUND`,
`RELAY_CAPABILITY_UNAVAILABLE`, `RELAY_REVOKED`.

## 17. Compatibilita e verifica end-to-end

La feature e completa solo quando sono osservati almeno questi scenari:

1. managed mode non apre finestre browser desktop;
2. `browser open/run/close` controlla la stessa tab mostrata in Studio;
3. resize e DPI scaling non spostano i click;
4. il primo input umano interrompe l'azione agente e viene applicato una volta sola;
5. durante takeover privato l'utente vede la pagina ma transcript e modello non ricevono dati;
6. profili di due progetti non condividono cookie o storage;
7. tab omonime di due chat non collidono;
8. redirect remoto non autorizzato sospende l'agente;
9. dialoghi, popup, download e upload hanno stati espliciti;
10. Console, Network e picker derivano dalla stessa tab e dallo stesso viewport;
11. Chrome Relay controlla soltanto la tab autorizzata;
12. runtime/Studio senza `browser-live-v1` mantengono il renderer screenshot attuale;
13. crash o chiusura Studio revocano ticket e non lasciano processi orfani;
14. smoke reale su Windows e almeno una verifica sulle altre piattaforme supportate.

Stato per S38 (contratto). Lo scenario 12 e osservato, non solo dedotto:

- `omp.exe` installato (runtime precedente) emette
  `{"type":"ready","protocolVersion":1,"supportedProtocolVersions":[1,2],"maxFrameBytes":1048576,"maxReassembledFrameBytes":67108864}`,
  senza `capabilities`: Studio non manda `negotiate_capabilities` e resta sul
  renderer screenshot;
- il runtime compilato dal branch S38 (`bun src/cli.ts --mode rpc-ui`) emette lo
  stesso frame byte per byte, risponde a `negotiate_capabilities` con
  `{"accepted":[]}` e rifiuta `browser_live_ticket` con
  `BROWSER_LIVE_NOT_NEGOTIATED`, perche nessun provider e registrato prima di
  S39;
- test di contratto verdi nei due repository: 267 test in Studio
  (`test/browser-live-contract.test.ts`, incluso il confronto byte a byte della
  fixture con il checkout runtime) e 38 test nel runtime
  (`packages/coding-agent/test/browser-live-contract.test.ts`), piu `tsgo
  --noEmit` e `biome check` sui file toccati;
- suite RPC preesistenti del runtime rieseguite: unico fallimento e il test
  Fireworks dipendente dalla rete, che fallisce identico anche sul commit base
  `311b390`.

La combinazione "runtime nuovo con provider registrato + Studio nuovo" e
coperta dai test con provider iniettato: diventa osservabile end-to-end con
S40, quando il trasporto live esiste.

Stato per S39 (broker e Chromium gestito). Osservati con smoke reale su
Windows 11, `bun packages/coding-agent/scripts/s39-managed-browser-smoke.ts`,
6/6 scenari:

| Scenario | Esito osservato |
|---|---|
| 1 — nessuna finestra desktop | daemon `omp.browser.managed` avviato, albero di processi del suo pid ispezionato via `Get-Process`/`Win32_Process`: nessuna finestra top-level (`MainWindowHandle != 0`) |
| 6 — isolamento profili | progetto A scrive `s39=project-a` + `localStorage` su `http://127.0.0.1:<porta>/`; il progetto B, sulla **stessa** origine, legge `{"cookie":"","stored":null}` |
| 7 — tab omonime | `chat-a::main` e `chat-b::main` sono due tab distinte nello stesso browser gestito, con titoli indipendenti |
| riapertura | dopo `releaseAllTabs`, il progetto A ritrova cookie e `localStorage`, il progetto B resta vuoto |
| 13 (parziale) — chiusura senza orfani | `releaseAllTabs` azzera il registro del broker; lo stop del daemon fa uscire il pid Chromium |
| 13 (parziale) — crash senza orfani | un host figlio apre una tab gestita e viene ucciso con `SIGKILL` senza teardown: il Chromium del suo progetto esce comunque, per teardown dell'ultimo client del broker |

Altre verifiche di S39:

- 19 test comportamentali nuovi
  (`packages/coding-agent/test/tools/browser-session-broker.test.ts`) e 38 test
  di contratto S38 ancora verdi;
- suite browser preesistenti del runtime: 78 test verdi su
  `browser-session-broker`, `browser-live-contract`, `browser-lifecycle-leak`,
  `browser-open-lease`, `browser-dispose-timeout`, `browser-profile-cleanup`,
  `browser-cmux-release-mid-run`;
- `browser-attach` e `browser-tab-worker-startup` hanno due fallimenti che si
  riproducono identici sul commit base `e0e1a9d` (avvio Chromium reale su
  questa macchina), quindi non sono regressioni di S39;
- suite `test/rpc`: 4 fallimenti sul branch contro 5 sul commit base — tutti
  preesistenti e dipendenti da rete/tempi;
- `tsgo --noEmit` e `biome check` verdi sui pacchetti toccati.

Stato per S40 (stream live binario e backpressure). Osservati con smoke reale su
Windows 11, `bun packages/coding-agent/scripts/s40-live-stream-smoke.ts`,
5/5 scenari:

| Scenario | Esito osservato |
|---|---|
| 1 — stream live su pagina dinamica | ricezione continua di frame binari con header BLF1, sequenza monotona crescente, metadati viewport 1280x800 e payload JPEG reale da Chromium gestito |
| 2 — backpressure e newest-frame-wins | client lento che trattiene l'ack; scarto deterministico di 11 frame intermedi obsoleti; all'ack il client riceve il frame più recente senza backlog |
| 3 — reconnect deterministico | chiusura WebSocket e riconnessione con ticket fresco; ripresa istantanea dello stream live sulla stessa tab senza perdite di stato |
| 4 — screenshot tool a risoluzione reale | `page.screenshot()` mantiene il viewport reale dichiarato (1280x800), non influenzato da canvas o stream |
| 5 — fallback screenshot non negoziato | `issueTicket` risponde `BROWSER_LIVE_UNAVAILABLE` quando il live server non e avviato; gli screenshot del tool continuano a funzionare regolarmente |

Altre verifiche di S40:

- 10 nuovi test di streaming, backpressure e autenticazione loopback
  (`packages/coding-agent/test/tools/browser-live-stream.test.ts`), 19 test del broker e
  38 test di contratto S38 verdi (totale 67 test browser nel runtime upstream);
- 272 test smoke e di contratto verdi in Studio (`npm test`);
- 136 unit test Rust verdi in `src-tauri` (`cargo test`);
- `tsgo --noEmit` e `biome check` verdi nel runtime upstream;
- `npm run check` (904 file controllati, 0 errori, 0 warning) e `cargo check` verdi in Studio;
- Modulo backend Studio `src-tauri/src/browser_live.rs` con connessione loopback WebSocket,
  parsing BLF1, invio automatico ack e inoltro a Svelte via IPC `Channel`.

Stato per S45 (dialoghi, popup, file e registrazione). Osservati con smoke reale su
Windows 11, `bun packages/coding-agent/scripts/s45-dialogs-files-smoke.ts`,
16/16 scenari (copre lo scenario 9 della matrice):

| Scenario | Esito osservato |
|---|---|
| 1 — alert | stato esplicito `open`, run agente abortita subito con `BROWSER_DIALOG_OPEN` senza congelare il supervisor, risposta utente `accepted` con `responder: "user"` |
| 2 — confirm annullato | dialog `dismissed`, risposta consegnata al renderer e verificata nel DOM con `confirm:false` |
| 3 — prompt | dialog `accepted` con `promptText: "risposta S45"`, valore consegnato e verificato nel DOM con `prompt:risposta S45` |
| 4 — errori dialogo | seconda risposta su dialogo risolto respinta con `DIALOG_ALREADY_SETTLED`, id inesistente con `DIALOG_NOT_FOUND` |
| 5 — beforeunload | gesto utente reale su pulsante, navigazione abortita con stato esplicito `beforeunload`, uscita confermata dall'utente |
| 6 — policy dialogs:"accept" | run non interrotto, dialogo risolto istantaneamente con `responder: "policy"`, DOM aggiornato con `confirm:true` |
| 7 — popup | click su `window.open`, target adottato con `ownsPage: true`, registrato con `openerTabId` e stessa `chatSessionId`, supervisionato `alive` |
| 8 — download con consenso | `Browser.setDownloadBehavior` agganciato sulla sessione browser in quarantena di progetto, promozione in artifact di chat con nome originale e hash verificato su disco |
| 9 — errori download | decisione duplicata su download concluso respinta con `DOWNLOAD_NOT_ALLOWED`, guid inesistente con `DOWNLOAD_NOT_FOUND` |
| 10 — upload autorizzato | `tab.uploadFile` dell'agente bloccato fail-closed con `UPLOAD_NOT_AUTHORIZED`; apertura file input via `Page.setInterceptFileChooserDialog`, autorizzazione dei soli percorsi scelti dall'utente |
| 11 — errori upload | chooser sconosciuto risponde `FILE_CHOOSER_NOT_FOUND`, file inesistente con `UPLOAD_NOT_AUTHORIZED`, annullamento esplicito con stato `canceled` |
| 12 — capability distinte | geolocalizzazione e notifiche partono a `denied`, concessione di `geolocation` porta lo stato a `granted` mantenendo `notifications` a `denied` |
| 13 — recording video | avvio screencast JPEG a 15 fps, muxing atomico in `MjpegAviWriter` (RIFF/AVI, chunk `00dc`, index `idx1`), 37 fotogrammi reali senza dipendenza da `ffmpeg`, stop a vuoto risponde `RECORDING_NOT_ACTIVE`, doppio start con `RECORDING_ALREADY_ACTIVE` |
| 14 — takeover durante dialogo | takeover utente incrementa epoch e preserva il dialogo `open`, risposta successiva accettata regolarmente |
| 15 — chat chiusa | rilascio tab per owner chiude i dialoghi pendenti con `responder: "system"`, finalizza la registrazione in corso senza corruzioni |
| 16 — cleanup | cancellazione dati di progetto elimina simultaneamente il profilo Chromium e tutti gli artifact di download e registrazione |
| test unitari | 361 test verdi in Studio (`test/browser-dialogs-files.test.ts`), 104 test browser verdi nel runtime (`test/tools/browser-tab-events.test.ts`), 0 errori `svelte-check` (916 file), 146 unit test Rust verdi in `src-tauri` (`cargo test`) |

Stato per S46 (Chrome Relay scoped). La verifica automatizzata copre due target
simulati; la conservazione dell'autenticazione deriva dal fatto che il target
Chrome non viene chiuso:

| Scenario | Esito osservato |
|---|---|
| selezione minima | `GET /studio/targets` espone soltanto target id, titolo, origine e stato attivo; nessun percorso URL viene inoltrato |
| grant | token casuale da 256 bit, TTL 30 s, legato a progetto/chat/target; uno scope errato consuma il token e il riuso viene rifiutato |
| isolamento con due tab | discovery e auto-attach mostrano soltanto `PAGE1`; attach, comandi ed eventi relativi a `PAGE2` non raggiungono la connessione scoped |
| nessuna nuova tab/finestra | `Target.createTarget` e `Target.closeTarget` sono rifiutati dai test della connessione Studio; [INFERENZA DAL CODICE] il percorso non contiene launch di Chrome |
| revoca e teardown | [INFERENZA DAL CODICE] disconnessione esplicita, perdita del Relay e shutdown rimuovono la tab dal broker, revocano ticket live e chiudono frame/input senza inviare `close` alla tab Chrome |
| fallback reale | server S46 avviato su Windows e interrogato senza estensione collegata: HTTP 503 `relay extension is not connected`; il broker restituisce `RELAY_UNAVAILABLE` senza tentare un endpoint CDP piu ampio |
| test | 46 test Relay/runtime verdi, 362 smoke test Studio verdi, `svelte-check` su 916 file senza errori o warning, build Vite di produzione completata |

Stato per S47 (Hardening e matrice end-to-end multipiattaforma). Osservati con smoke reale su Windows 11 x64, suite di unit test, build di produzione e test comportamentali su 14/14 scenari della matrice §17:

| Scenario | Esito osservato |
|---|---|
| 1 — managed mode senza finestra | Daemon `omp.browser.managed` avviato con `--headless=new`, `--no-startup-window`, `--remote-debugging-port=0`; albero processi `Win32_Process` privo di finestre visibili (`MainWindowHandle == 0`) verificato in `s39-managed-browser-smoke.ts` (PASS 1). |
| 2 — browser open/run/close su stessa tab | `s40-live-stream-smoke.ts` (PASS 1 & 4): screencast binario BLF1 continuo a 60 fps con metadati viewport coerenti, dimensione reale dello screenshot (1280x800) invariante rispetto a stream e canvas. |
| 3 — resize e DPI scaling | Proiezione coordinate CSS `mapClientToViewportCoords` e normalizzazione delta rotellina `mapWheelToViewportScroll` invarianti su resize finestra, splitter, preset 768px/390px e display scaling @1x, @1.25x, @1.5x, @2x verificati in `test/browser-viewer.test.ts`. |
| 4 — takeover atomico e singolo dispatch | `test/browser-control-epochs.test.ts` e `s45-dialogs-files-smoke.ts` (PASS 14): primo input umano bufferizzato e inviato 1 sola volta a CDP, `controlEpoch++`, `controller: "user"`, abort immediato fail-closed delle run agente pendenti con `CONTROL_INTERRUPTED`. |
| 5 — takeover privato | `test/tools/browser-live-stream.test.ts` e `test/browser-control-epochs.test.ts`: attivazione manuale o su campi password/CAPTCHA, frame loopback continuano con `meta.privacy = "private"`, agente bloccato con `PRIVATE_TAKEOVER_ACTIVE`, zero leak nel transcript/DOM/console/rete. |
| 6 — isolamento profili tra progetti | `s39-managed-browser-smoke.ts` (PASS 2 & 4): directory isolate `~/.omp/browser-profiles/<projectId>`; progetto A scrive cookie e localStorage su `http://127.0.0.1:<porta>/`, progetto B sulla stessa origine legge cookie vuoto e storage nullo; riapertura ripristina solo il profilo del progetto corretto. |
| 7 — tab omonime di chat distinte | `s39-managed-browser-smoke.ts` (PASS 3): chiavi `chat-a::main` e `chat-b::main` aprono target distinti nello stesso Chromium gestito senza collisioni, con titoli e stati indipendenti. |
| 8 — redirect non autorizzato | `test/tools/browser-origin-policy.test.ts` e `test/browser-origin-policy.test.ts`: navigazione top-level del main frame verso origine remota non concessa sospende l'agente con stato `originPermission: "pending"` e abort `ORIGIN_NOT_ALLOWED`; subresource e CDN non bloccati. |
| 9 — dialoghi, popup, download e upload | `s45-dialogs-files-smoke.ts` (16/16 scenari): stati espliciti `BrowserDialogState`, popup adottati in `openerTabId` e stessa chat, download trattenuti in quarantena di progetto e promossi su consenso, upload bloccato fail-closed con `UPLOAD_NOT_AUTHORIZED` salvo file scelti da dialogo nativo OS, 4 permessi W3C indipendenti, video AVI/MJPEG deterministico. |
| 10 — console, rete e picker coerenti | `test/browser-inspector.test.ts`: `ConsoleRingBuffer` (500 item, deduplicazione con contatore, stack trace), `NetworkRingBuffer` (200 item, correlazione requestId, body on-demand), `ActionRingBuffer` (100 item), element picker con coordinate viewport CSS e highlight tooltip. |
| 11 — Chrome Relay scoped | `test/tools/browser-relay-server.test.ts` e `test/tools/browser-relay-bridge.test.ts`: selettore con soli titolo/origine/stato attivo, grant a 256 bit monouso/30 s, connessione `/studio/cdp` target-scoped (altre tab inaccessibili, create/close vietati), probe falliti chiusi con diagnostica, revoca senza chiusura di Chrome. |
| 12 — fallback non negoziato | `test/browser-live-contract.test.ts` e `s40-live-stream-smoke.ts` (PASS 5): runtime privo di capabilities o disabilitato mantiene il renderer screenshot preesistente (`Browser.svelte`) e il ciclo tool_execution senza errori o tentativi di connessione loopback. |
| 13 — crash e chiusura senza orfani | `s39-managed-browser-smoke.ts` (PASS 5 & 6): chiusura tab azzera broker e spegne Chromium; kill anomalo (SIGKILL) dell'host omp termina comunque il processo Chromium per reaper dell'ultimo client; disconnessione o chiusura Studio (`resetBrowserLive`) azzera canali live senza orfani. |
| 14 — verifica piattaforme e smoke reale | Smoke reale osservato su Windows 11 x64 con 374 unit/smoke test Studio (`npm test`), 146 unit test Rust (`cargo test`), typecheck 916 file (`npm run check`), build produzione Vite (`npm run build`), avvio applicazione desktop (`smoke-test.py`). Bundle e workflow per macOS universal e Linux x64 verificati a livello di configurazione (`tauri.conf.json`, `gate.yml`, `release.yml`) e run CI; dichiarato esplicitamente che macOS e Linux non sono stati eseguiti localmente sulla workstation Windows. |

### ContrattiImmobili

Verifica eseguita su IIS locale (`Microsoft-IIS/10.0` attivo su porta 80): `http://localhost/` risponde `HTTP/1.1 200 OK`; `http://localhost/ContrattiImmobili/` risponde `HTTP/1.1 404 Not Found` (applicazione non distribuita o non montata su questa macchina). Secondo le regole vincolanti del progetto (`CLAUDE.md`), l'agente non pubblica né avvia autonomamente IIS. Browser Studio resta pronto a verificare l'URL non appena reso disponibile dall'utente, usando il profilo gestito o una tab Chrome personale autorizzata tramite Relay in caso di Windows Authentication.
## 18. Registro implementativo

Ogni step aggiunge una voce senza riscrivere la storia:

| Data | Step | Repository/commit | Contratto effettivo | Scostamenti e decisioni |
|---|---|---|---|---|
| 2026-09-02 | Pianificazione | `omp-studio-app` | Gate R23 e task S38-S47 | Specifica iniziale; nessun codice implementato |
| 2026-09-03 | S38 | `oh-my-pi` (checkout `../oh-my-pi-upstream`, branch `feat/s38-browser-live-v1-contract`, commit `e0e1a9d` su base `311b390`) + `omp-studio-app` (working tree, non committato al momento della stesura) | `browser-live-v1`: `capabilities` opzionale nel frame `ready`, comandi `negotiate_capabilities` e `browser_live_ticket`, identita `projectId/chatSessionId/browserSessionId/tabId`, `BrowserTabState`, `BrowserFrameMeta`, eventi `browser_live_tab_state` e `browser_live_closed`, 12 codici di errore, ticket loopback monouso con TTL 30 s. Fixture condivisa `browser-live-v1.json` identica nei due repository. | Capability annunciata solo con provider registrato (nessuno in S38); ticket come risposta e non come evento; presentazione singola del token; checkout upstream spostato fuori da `ricerca/`; nessuna PR upstream (branch locale). Dettaglio in `DECISIONS.md`, voce "S38 — Scostamenti". |
| 2026-09-03 | S39 | `oh-my-pi` (checkout `../oh-my-pi-upstream`, branch `feat/s39-browser-session-broker`, commit `73c8181` su base `e0e1a9d`); `omp-studio-app`: solo documentazione | `BrowserSessionBroker` in `packages/coding-agent/src/tools/browser/session-broker.ts`. Nuovo `BrowserKind` `managed`, motore predefinito con `browser.headless = true`. Profilo persistente `~/.omp/browser-profiles/<projectId>` con `projectId = hashPath(cwd)`, override `OMP_BROWSER_PROFILES_ROOT`. Daemon `omp.browser.managed` avviato lazy (`--headless=new`, `--no-startup-window`, `--remote-debugging-port=0`, `persist:false`). Tab indirizzate da chiave opaca `chatSessionId::tabName` con nome ergonomico separato e hook `onClosed`. `deleteProjectData` + `/browser clear-data`. Provider `browser-live` registrato in `runRpcMode` con ponte eventi e teardown. | `transports` vuoto finche non esiste il canale live di S40: la capability resta non annunciata e il fallback screenshot e lo stato osservato, non una degradazione. Profili sotto `~/.omp` del runtime, non `%LOCALAPPDATA%/omp-studio`: li possiede e li cancella il runtime. `read-pdf` e il fallback browser di web search migrati al motore gestito. Host senza broker (bun test, SDK) restano su Chromium locale al processo con profilo temporaneo. `/browser visible` resta l'unica finestra desktop possibile. Dettaglio in `DECISIONS.md`, Gate R23 / S39. |
| 2026-09-03 | S40 | `oh-my-pi` (checkout `../oh-my-pi-upstream`, branch `feat/s40-browser-live-stream`, commit `e521201` su base `73c8181`); `omp-studio-app` (working tree) | Canale loopback WebSocket autenticato per live streaming; wire format binario `BLF1` (4B magic + 4B uint32 BE lunghezza + JSON `BrowserFrameMeta` + JPEG binary bytes); controllo text JSON per ticket redemption (`redeem`/`redeemed`), ack (`ack`), stati (`tab_state`) e chiusura (`closed`); buffering limitato $O(1)$ con politica newest-frame-wins; backpressure hardware su `Page.screencastFrameAck` con pausa oltre 10 frame scartati; modulo backend Studio Rust `browser_live` con gestione connessione e isolamento segreti; fallback screenshot preservato quando live non disponibile. | Fixture condivisa `browser-live-v1.json` aggiornata e verificata identica nei due repository. |
| 2026-09-03 | S42 | `omp-studio-app` + `oh-my-pi-upstream` | `browser-live-v1` | Implementato arbitraggio esclusivo `agent` / `user` / `private-user` con `controlEpoch` incrementale, takeover atomico con primo input bufferizzato applicato 1 volta sola, abort fail-closed comandi agente in corso con `CONTROL_INTERRUPTED`, modalità takeover privato `PRIVATE_TAKEOVER_ACTIVE` con stream video locale continuato e transcript/screenshot/DOM/console isolati, handle bidirezionale per input/takeover/return_control/privacy via WebSocket e Tauri IPC. 309 smoke test e 141 test Cargo passati. |
| 2026-09-03 | S43 | `omp-studio-app` + `oh-my-pi-upstream` | `browser-live-v1` | Policy origini top-level: loopback (`localhost`, `127.0.0.1`, `[::1]`) consentiti automaticamente; nuove origini remote con consenso persistente per progetto (`pending`), blocco fail-closed con `ORIGIN_NOT_ALLOWED`; grant memorizzati per progetto (`Project.browserAllowedOrigins` e broker); rilevamento redirect top-level con sospensione automatica dell'agente; revoca immediata di origini concesse con transizione a `denied` e abort fail-closed; separazione top-level da subresource (CDN, immagini, script, font e fetch ammessi); redazione credenziali URL (`user:pass@`), header `Authorization`/`Cookie`/`Set-Cookie`, token Bearer e chiavi in eventi, log, errori e artifact; completo isolamento CDP e segreti. 317 smoke test e 146 test Cargo passati. |
| 2026-09-03 | S44 | `omp-studio-app` (working tree) + `oh-my-pi-upstream` | `browser-live-v1` | Inspector mirato su superficie BrowserViewer senza Chrome DevTools completo: Element Picker con coordinate viewport CSS e highlight overlay non invasivo (`tag`, `role`, `accessibleName`, `text`, `selector`, `boundingBox`, `computedStyles`, `component`, `crop` PNG); Console con ring buffer bounded (500 item), deduplicazione messaggi consecutivi (`count`), stack trace e redazione credenziali/token Bearer; Network con ring buffer bounded (200 item), aggiornamento in-place per `requestId`, filtri per errori/lente/XHR, redazione header sensibili e fetch body on-demand; Actions timeline bounded (100 item); dock retrattile inferiore con navigazione da tastiera protetta da intercettazione indebita; invio selettivo contesto strutturato e screenshot al prompt del Composer via evento `composer-insert-context`. 335 smoke test e 146 test Cargo passati. |
| 2026-09-04 | S45 | `omp-studio-app` + `oh-my-pi-upstream` (branch `feat/s40-browser-live-stream`) | `browser-live-v1` esteso: 10 nuovi codici errore (`DIALOG_*`, `DOWNLOAD_*`, `FILE_CHOOSER_*`, `UPLOAD_*`, `CAPABILITY_*`, `RECORDING_*`), stati `BrowserDialogState`, `BrowserDownloadState`, `BrowserFileChooserState`, `BrowserCapabilityState`, `BrowserRecordingState`, messaggi client/server live dedicati, `openerTabId` su `BrowserTabState`. | Nessun dialogo blocca il supervisor: abort immediato con `BROWSER_DIALOG_OPEN` senza policy; popup adottati con `ownsPage: true` nella stessa chat; download isolati in quarantena di progetto via sessione browser e promossi solo su consenso; upload blindato da comando nativo Tauri `browser_live_pick_upload_files` e gating fail-closed `UPLOAD_NOT_AUTHORIZED`; 4 capability distinte W3C; registrazione video MJPEG/AVI pura con `MjpegAviWriter` senza dipendere da `ffmpeg`; UI completa in `BrowserViewer.svelte` con modal dialoghi, pila consensi e strip artifact. |
| 2026-09-04 | S46 | `omp-studio-app` + `oh-my-pi-upstream` (branch `feat/s40-browser-live-stream`) | `browser-live-v1` esteso con RPC `browser_relay_targets`, `browser_relay_authorize`, `browser_relay_revoke`; grant Relay 256 bit monouso/30 s; `/studio/cdp` target-scoped; errori `RELAY_*`; `BrowserTabState.mode = chrome-relay`. | Metadati picker limitati a titolo/origine/stato attivo e rimossi al consenso; probe screencast/input/DOM sul solo target; stessa BrowserViewer/control epochs/private takeover/element picker; revoca disconnette CDP/live senza chiudere Chrome. |
| 2026-09-04 | S47 | `omp-studio-app` (working tree) + `oh-my-pi-upstream` (branch `feat/s40-browser-live-stream`) | `browser-live-v1` stabilizzato e validato | Hardening completo: chiusura deterministica stream live su `studio_exit`/`studio_error`/`close` (`resetBrowserLive`), riconnessione automatica con ticket fresco e backoff limitato in `BrowserViewer`, focus trap accessibile (`trapFocus`) su selettore Relay e dialoghi JS, navigazione browser tastiera/toolbar (`Alt+Left`, `Alt+Right`, `F5`), rimozione scaffold non funzionante, buffer messaggi backend Tauri limitato a 128 con tetto di 32 sessioni concorrenti. Tutti i 14 scenari §17 superati. Gate R23 SUPERATO. |
Uno step non e concluso finche questa tabella, le sezioni tecniche interessate e `docs/PLAN.md` non riflettono il comportamento effettivo. Se il codice rende una parte della specifica non valida, aggiornare prima la decisione in `docs/DECISIONS.md`; non lasciare documentazione aspirazionale presentata come implementata.

## 19. Sequenza dei task

| Step | Ambito | Dipende da | Deliverable principale |
|---|---|---|---|
| S38 | Contratto `browser-live-v1` | Gate R23 | Schema versionato e fixture compatibilita |
| S39 | Runtime broker e Chromium gestito | S38 | Sessioni/profili/tab senza finestra |
| S40 | Stream live e backpressure | S39 | Frame binari e stato tab |
| S41 | BrowserViewer centrale | S40 | Superficie live e toolbar |
| S42 | Control epochs e takeover privato | S41 | Arbitraggio completo agente/utente |
| S43 | Origini, capability e redazione | S42 | Confini di sicurezza fail-closed |
| S44 | Inspector mirato | S43 | Picker, Console, Network, Actions |
| S45 | Dialoghi, popup, file e recording | S44 | Edge case browser espliciti |
| S46 | Chrome Relay su tab scelta | S45 | Sessione personale opzionale |
| S47 | Hardening e verifica multipiattaforma | S46 | Matrice E2E, recovery e docs finali |

Gli step sono strettamente sequenziali. Ogni task in `.omp/tasks.json` deve citare questo documento e aggiornare il registro implementativo prima di essere marcato completato.
