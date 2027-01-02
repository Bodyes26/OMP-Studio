# Modelli gratuiti — ruolo `free` gestito da Studio

## Fonti e approvazione

- **Q1**, messaggio dell'utente del 2026-12-13: «voglio aggiungere come opzione facilitante per l'utente la possibilità di usare modelli gratuiti, almeno come subagenti», «operatori come openrouter, opencode, commandcode e simili offrono modelli stealth in uso gratuito per un periodo limitato», «un meta-modello "free" che studio tiene aggiornato [...] o tipo un ruolo che abbia i modelli e fallback», «studio deve gestire al 100% e funzionare strabene [...] il cambio dei modelli quando escono dal periodo free, se cambiano, se ci sono modelli bloccati nella regione, scoprirne di nuovi».
- **P1**, proposta della sessione del 2026-12-13: ruolo `free` scritto da Studio nella configurazione di omp (pool con catena di riserva), senza proxy locale. Approvata con «ok ci sta».
- **Q2**, messaggio dell'utente del 2026-12-13, risposte alle domande aperte:
  1. ripiego finale per i subagenti: «se un modello ha chiamato un subagente con ruolo free e nessun modello risponde credo che l'agente sia abbastanza intelligente da creare un altro subagente con un altro ruolo quindi boh, lo lasciamo lì?»;
  2. privacy: «la privacy è opt-in per provider e lo fa già l'utente quando si crea l'api key o fa l'accesso, possiamo anche solo guidarlo lì. ci sta poter dire "escludi il ruolo free per questi progetti", quindi ad esclusione»;
  3. automazioni: «ci sta anche per automazioni e lavori in background ma lì dobbiamo mettere il fallback se tutti i free non rispondono di tornare a tiny»;
  4. feed curato: «non sarebbe male [...] cerca pure altri provider e vedi di inserire anche le specifiche che servono per i vari provider, tipo openrouter devi avere 10€ di credito per limiti più alti, opencode serve abbonamento go, orcarouter devi avere account validato ecc deve essere tutto spiegato»;
  5. setup: «metterla come opzione per l'utente nel setup iniziale, dopo aver impostato i provider e modelli iniziali, chiedere con uno switch se vuole aggiungere il ruolo "free" con una breve spiegazione di cosa fa e consigli di provider da impostare che di solito danno modelli gratuiti. Questa sarà poi la stessa impostazione che dici di mettere nelle impostazioni».

- **Q3**, messaggio dell'utente del 2026-12-13: «ho trovato anche freeai.com da aggiungere ai provider. Comunque sì procedi».

Stato di tutti gli ID: **attivo**, approvato il 2026-12-13, implementato il 2026-12-13 nel backend (`src-tauri/src/free_models/`), nell'avvio di omp (sessioni, terminali, lavori in background, automazioni), in Impostazioni → Modelli → Gratuiti e nel passo «Modelli gratuiti» del setup. Il feed del catalogo è `site/public/free-models.json`. I fatti di omp su cui poggiano sono in «Fatti verificati»; le verifiche in fondo.

## Registro

### Pool e configurazione

| ID | Fonte | Requisito e scenario concreto |
|---|---|---|
| FREE-001 | Q1; P1 | Studio mantiene un ruolo `free` nella configurazione di omp: `modelRoles.free` con il pool in ordine e `retry.fallbackChains.free` sempre presente, anche con un solo modello. Un ruolo senza catena propria eredita quella di `default`: senza la catena, un subagente gratuito finirebbe sul modello principale. Nessun proxy locale: il ruolo funziona anche con omp lanciato fuori da Studio e la vista dei subagenti mostra il modello reale. |
| FREE-002 | Q1; P1 | Mai a pagamento. Un modello entra nel pool solo se è gratuito per costruzione oppure se l'API del provider ne dichiara esplicitamente il prezzo zero su ogni voce (come gli stealth di OpenRouter senza `:free`). È gratuito per costruzione un modello `:free` o `-free`, con `isFree` su Kilo, di un provider che serve solo modelli gratuiti come FreeAI, o che segue la regola del provider nel catalogo (FREE-030). Un prezzo variabile (`-1`), a scaglioni (`overrides`) o assente esclude il modello. `cost: 0` con `pricingStatus: unknown` nel catalogo di omp non basta. Il prezzo si ricontrolla prima di ogni scrittura della configurazione. Studio non usa mai il parametro `models` di OpenRouter: il ripiego che offre verso varianti a pagamento viene fatturato. |
| FREE-003 | Q1; P1 | Nel pool entrano solo modelli che reggono il lavoro di un subagente: chiamata a strumenti superata nella prova (FREE-012), testo in ingresso e in uscita, contesto almeno di 64k token. |
| FREE-004 | P1 | Studio scrive solo le chiavi che possiede (`modelRoles.free`, `modelRoles.free-auto`, le due catene, l'agente `free` e gli override che l'utente attiva) e ricorda l'ultimo valore scritto. Se l'utente le ha modificate a mano, Studio non sovrascrive: segnala la differenza e chiede. Le altre chiavi di `config.yml` restano invariate nel contenuto (il file viene riserializzato: possono cambiare spazi e virgolette, non i valori). |
| FREE-005 | Q1; P1 | Studio offre un agente `free` (compiti generici su modelli gratuiti), che l'agente principale può scegliere, e un interruttore per ogni tipo di subagente esistente (`scout`, `sonic`…) che lo fa girare su `@free`. Se `task.perCallModel` è attivo, `@free` è fra i modelli ammessi. Con il pool vuoto l'agente `free` e gli override vengono sospesi (`task.disabledAgents`), così l'agente principale non lo sceglie per poi fallire. |
| FREE-006 | Q1 | Un provider in `disabledProviders` non può servire il pool: omp ne esclude i modelli ovunque, anche dalle catene. Studio lo segnala e chiede se riabilitarlo, spiegando che i suoi modelli torneranno nel selettore; non lo riabilita da solo. I provider non integrati in omp (Requesty, OrcaRouter, Nous…) si aggiungono come provider personalizzati in `models.yml`, con i soli modelli gratuiti. |

### Gestione automatica

| ID | Fonte | Requisito e scenario concreto |
|---|---|---|
| FREE-010 | Q1 | Scoperta: all'avvio, ogni 6 ore e con «Aggiorna ora», Studio legge i cataloghi dei provider collegati e propone i nuovi modelli gratuiti. Uno stealth comparso su OpenRouter entra nel pool dopo la prova, senza intervento dell'utente. |
| FREE-011 | Q1 | Fine del periodo gratuito o cambio: un modello che sparisce dal catalogo, cambia prezzo, supera la data di scadenza dichiarata o risponde 402/404 esce dal pool. La configurazione viene riscritta e un avviso non bloccante dice quale modello è uscito e perché. |
| FREE-012 | Q1 | Prova: una richiesta minima con una chiamata a uno strumento, all'ingresso nel pool e dopo un errore. Esiti distinti: funziona, bloccato nella regione, impostazione privacy del provider da attivare, quota esaurita fino al reset, rimosso, a pagamento, strumenti non funzionanti. Le prove rispettano le quote giornaliere dei provider (es. 50 richieste al giorno su OpenRouter). |
| FREE-013 | Q1 | Blocco regionale: un modello bloccato nella regione di questa macchina esce dal pool solo su questa macchina. Con più istanze collegate si condivide la scelta dell'utente, non lo stato di salute. |
| FREE-014 | Q1 | Quote: quando un provider esaurisce la quota gratuita giornaliera i suoi modelli scendono in fondo al pool fino al reset, poi tornano al loro posto. Studio lo riconosce dall'errore di quota, nella prova o durante il lavoro, e lo applica a tutto il provider fino alla mezzanotte UTC: `GET /api/v1/key` di OpenRouter richiederebbe la chiave che omp conserva e Studio non legge (DECISIONS, FREE punto 6). |
| FREE-015 | Q1 | Durante il lavoro, un subagente che ricade su una riserva o fallisce su un modello del pool (`retry_fallback_applied`, `auto_retry_end`, `retryFailure` nel risultato) segnala il modello a Studio, che lo declassa e riscrive la configurazione; omp la ricarica a caldo e il subagente successivo parte dal modello sano. |
| FREE-016 | Q1 | `retry.fallbackOn` è globale e Studio non lo cambia. Con `usage-limit` omp non scorre la catena su 429 e 5xx: la sezione dei modelli gratuiti lo dice, perché in quel caso la rotazione avviene solo fra un subagente e l'altro (FREE-015). |

### Ripiego finale

| ID | Fonte | Requisito e scenario concreto |
|---|---|---|
| FREE-020 | Q2.1 | Subagenti: la catena `free` contiene solo modelli gratuiti. Se nessuno risponde, l'errore torna all'agente che ha lanciato il subagente (`retryFailure`), che decide (per esempio un nuovo subagente con un altro ruolo). Studio non aggiunge riserve a pagamento. |
| FREE-021 | Q2.3 | Automazioni e lavori in background usano il ruolo `free-auto`: stesso pool di `free`, con in coda il selettore concreto del modello di `tiny` (le catene non accettano `@tiny`). Se tutti i gratuiti falliscono il lavoro prosegue su `tiny` nello stesso turno, senza ripartire da capo. Se `tiny` è già nel pool non viene ripetuto, e l'avviso dice che non c'è stato ripiego. `free-auto` non compare nell'editor dei ruoli. |

### Privacy ed esclusioni

| ID | Fonte | Requisito e scenario concreto |
|---|---|---|
| FREE-022 | Q2.2 | Nessun consenso aggiuntivo in Studio: il consenso è quello che l'utente dà al provider. Studio spiega per ogni provider dove si trova l'impostazione e, quando un errore la indica come causa, porta lì l'utente invece di scartare il modello. Esempi: OpenRouter «Model training (free models)» in Privacy, altrimenti 404 «No endpoints found matching your data policy»; OpenCode Go «Allow paid endpoints that train on request data», altrimenti 400. |
| FREE-023 | Q2.2 | «Escludi il ruolo free per questi progetti»: in un progetto escluso nessun subagente, automazione o lavoro in background usa modelli del pool, nemmeno se l'agente li chiede. Studio apre omp in quel progetto con una configurazione sovrapposta (`--config`) che sospende l'agente `free`, annulla gli override di FREE-005 e toglie `@free` dai modelli ammessi. Nessun file nel repository: `<progetto>/.omp/config.yml` resta dell'utente. |

### Setup, impostazioni, catalogo dei provider

| ID | Fonte | Requisito e scenario concreto |
|---|---|---|
| FREE-030 | Q2.4 | Studio ha un catalogo dei provider che di solito offrono modelli gratuiti. Per ognuno: come riconoscere i modelli gratuiti, requisiti dell'account spiegati per esteso, limiti e orario di reset, dove si attiva la privacy, restrizioni di regione e stabilità (gratuito permanente o a rotazione). Esempi: OpenRouter 50 richieste al giorno, 1000 dopo 10 $ di crediti acquistati; OpenCode Go con abbonamento e impostazione privacy; OrcaRouter con account GitHub non recente o 20 $ spesi. Il catalogo si aggiorna da un feed `free-models.json` pubblicato sul sito di Studio, senza nuova release; una copia inclusa nell'app vale quando il feed non risponde. La scoperta dal vivo (FREE-010) resta la fonte su quali modelli esistono; il feed aggiunge spiegazioni, regole e modelli da escludere. |
| FREE-031 | Q2.5 | Setup iniziale: dopo i passi Provider e Ruoli (SET-011, SET-012), uno switch «Aggiungi il ruolo free» con una breve spiegazione e i provider consigliati dal catalogo (FREE-030), ciascuno con il suo requisito in una riga e il collegamento tramite il login esistente (SET-011, SET-040). |
| FREE-032 | Q2.5 | La stessa impostazione vive in Impostazioni → Modelli: switch, provider consigliati, stato di ogni modello del pool (attivo, in scadenza il…, bloccato qui, quota esaurita fino alle…, rimosso), modelli da fissare o escludere, progetti esclusi (FREE-023), «Aggiorna ora». Setup e impostazioni leggono e scrivono lo stesso stato. |

## Fatti verificati (fase 0, omp 19.6.0, 2026-12-13)

| Fatto | Prova | ID |
|---|---|---|
| `modelRoles.<ruolo>` è una lista ordinata, vince il primo modello disponibile; un ruolo nuovo come `free` vale se la chiave esiste. `@free` mancante: «Model "@free" not found» (CLI), «has no usable model» (subagente). | Sorgente incluso nel binario (`config/model-selector.ts`, `model-resolver.ts`); prove CLI in `/tmp` | FREE-001, FREE-005 |
| Un ruolo senza catena propria eredita `retry.fallbackChains.default`. Una chiamata a `opencode-go/iceman-contributor-free` fallita con 400 è passata a `openai-codex/gpt-6.2-sol` e poi a `cursor/claude-opus-5-5`, che ha risposto. | `omp -p --no-session --model opencode-go/iceman-contributor-free`; log `~/.omp/logs/omp.2026-12-13.68703.log` | FREE-001, FREE-020 |
| `fallbackOn` filtra solo gli errori di quota (402): con `usage-limit` 429 e 500 non scorrono la catena, con `except-usage-limit` il 402 non la scorre, con `any` scorrono tutti. Catena esaurita: `auto_retry_end` con `finalError`, nel subagente `retryFailure` verso l'agente che l'ha lanciato. Nessuna impostazione per ruolo. | Provider fittizio locale in `/tmp`, otto combinazioni | FREE-016, FREE-020 |
| `disabledProviders` esclude i modelli anche da ruoli, catene e frontmatter. | Sorgente (`model-registry`, `getAvailable`) e prova | FREE-006 |
| `config.yml` si ricarica a caldo: il subagente e il tentativo successivi leggono i valori nuovi; il modello principale della sessione non cambia. | Sorgente (`settings.ts`, watcher) | FREE-015 |
| `--model` accetta `@ruolo` ma non liste; il ripiego vale anche in `-p`. Le catene vogliono selettori concreti. | Prove CLI | FREE-021 |
| Configurazione di progetto in `<progetto>/.omp/config.yml`, merge profondo, le liste si sostituiscono; può impostare `modelRoles.free`, `task.agentModelOverrides`, `task.disabledAgents`. Esiste la sovrapposizione `--config`. | Sorgente (`#ae`, `ro`) e prove | FREE-023 |
| I modelli `-free` di OpenCode Go rispondono via API da omp solo con l'impostazione privacy attiva (400 con il collegamento alla console). Nella ricerca risultavano «solo dentro OpenCode»: vale per Zen [INFERENZA, non provato], non per Go. | Stessa chiamata `omp -p` | FREE-022, FREE-030 |
| La prova con un solo strumento (`--no-tools --tools read`) e la sovrapposizione `retry.enabled: false`, `retry.modelFallback: false` non passa ad altri modelli. `opencode-go/muse-ember-1.1-free` ha letto il file in 5 s, `opencode-go/iceman-contributor-free` si è fermato in 3 s sul 400 di privacy. | Prova reale `omp -p` in `/tmp/free-probe` | FREE-012 |
| Il provider `kilo` integrato in omp chiede una chiave anche per i modelli gratuiti («No API key found for kilo»), mentre il gateway li serve senza account. L'uso anonimo richiede un provider personalizzato con `auth: none`. | Stessa prova | FREE-006, FREE-030 |
| omp segnala senza stato HTTP i propri errori locali: «Provider "openrouter" is disabled. Remove "openrouter" from disabledProviders…» e «Model "…" not found» (catalogo di omp non ancora aggiornato). | Prova reale `omp -p` | FREE-006, FREE-012 |
| La sovrapposizione `--config` è uno strato delle impostazioni (globale, progetto, sovrapposizione, override, in quest'ordine) e i worker dei subagenti ricevono lo stesso stato, sovrapposizione compresa. A ogni ricarica di `config.yml` la sovrapposizione viene riapplicata sopra. | Sorgente (`Settings`: `#Pe`, `applyMirrorState`, `#zt`) | FREE-021, FREE-023 |

## Ricerca sui provider

Rapporto completo, con fonti e date, in `ricerca/modelli-gratuiti-provider-2026-12-13.md` (locale, non versionato). Base del feed di FREE-030: provider utilizzabili (Kilo anonimo, OpenRouter, OpenCode Go, FreeAI, Requesty, OrcaRouter, Nous, Google AI Studio, Z.ai, NVIDIA, Groq, Cloudflare Workers AI, SambaNova, Cohere, OVHcloud, ModelScope) ed esclusi con motivo (Command Code, Cline, Mistral, Cerebras, Together, Hugging Face, Vercel, Chutes, GitHub Models, iFlow, Qwen Portal, Novita, SiliconFlow fuori dalla Cina).

**FreeAI** (Q3; sito www.freeai.com letto il 2026-12-13):
- API compatibile OpenAI su `https://www.freeai.com/api/v1`, con un token creato da Impostazioni → API.
- Accesso con un account Cheaper Inference, senza carta.
- 100 richieste al minuto per account, nessun limite giornaliero.
- Instrada solo verso modelli gratuiti: se uno è saturo passa al gratuito successivo, mai a uno a pagamento.
- Modelli automatici `auto/coding:free`, `auto/chat:free`, `auto/reasoning:free`, oppure qualunque gratuito per nome. L'elenco `/api/v1/models` richiede il token.
- Privacy: il provider che risponde vede il prompt e alcuni possono addestrarsi sui dati; la pagina dei modelli dice quali.
- Non è integrato in omp: si collega come provider personalizzato in `models.yml`. Studio ne riconosce l'host e tratta come gratuiti tutti i suoi modelli.

## Rapporti con altri registri

- Il resolver dei ruoli del setup (SET-042, `DECISIONS.md`) continua a escludere `:free`: il pool è un percorso separato e opzionale.
- FREE-005 estende i modelli ammessi di SUB-001…008 senza cambiarne le regole.
- La prova di FREE-012 è una richiesta a un modello gratuito, quindi non contraddice SAL-006 (nessuna richiesta AI a pagamento per le verifiche).

## Verifiche

| Data | ID | Scenario | Esito | Prova |
|---|---|---|---|---|
| 2026-12-14 | FREE-031, FREE-032 | Il passo del setup e le preferenze di sincronizzazione compilano con i messaggi in entrambe le lingue; i comandi nativi del pool sono ammessi dalla capability desktop | Controllo tipi e test ACL verdi; nessuna prova interattiva del setup desktop | `npm run verify:nightly` (2.372 test frontend e 1.069 test Rust superati) |
| 2026-12-13 | FREE-002, FREE-003, FREE-011, FREE-012 | Test Rust del modulo `free_models` su estratti reali dei cataloghi OpenRouter e Kilo, sul catalogo di omp con un provider FreeAI e sugli errori reali di omp e dei provider. Unione con fonte offline, budget delle prove, esito di provider esteso ai modelli fuori budget, nuova prova alla mezzanotte UTC | Verdi | `cargo test --lib free_models`, sessione corrente |
| 2026-12-13 | FREE-010, FREE-012 | Scoperta e prova reali su questa macchina con un test temporaneo, poi rimosso. OpenRouter 14 gratuiti, Kilo 11, catalogo omp 3 | Lyria esclusi per assenza di strumenti. `opencode-go/muse-ember-1.1-free` e `subq-savant-1.4-free` nel pool. `iceman-contributor-free` in attesa dell'impostazione privacy, con il collegamento alla console. OpenRouter «disabilitato», Kilo «senza credenziali». Questa prova ha mostrato che l'esito di provider non raggiungeva i modelli fuori budget: corretto e coperto dal test | Output del test temporaneo, sessione corrente |

2026-12-24, correzioni prima della 1.12.0 (utente: «correggi pure tutto, non solo i più gravi, ma anche tutti gli altri problemi che hanno trovato») — FREE-002: una prova che dopo la quota fattura a consumo non entra nel gruppo automatico; se il catalogo non lo dichiara, è esclusa. FREE-023: l'esclusione del progetto vale anche per titoli, suggerimenti e ruoli ausiliari. Prova: test Rust `free_models` e `test/free-models-provider-save.test.ts`.

2026-12-29 (utente: «correggi i punti 1, 2 e 3») — FREE-010: i modelli scoperti si scrivono senza `input`, così omp usa le capacità del suo catalogo e non perde le immagini. Il «solo testo» già scritto da Studio si toglie una volta sola (`inputReleased` nello stato); da lì in poi `input: [text]` è una scelta dell'utente e resta. Prova: test Rust `solo_testo_di_studio_si_toglie_una_volta_sola` e `input_vuoto_toglie_la_chiave_e_assente_la_conserva`; su omp 19.8.16 lo stesso modello senza `input` accetta immagini, con `[text]` no.

2026-12-24 — FREE-030: Studio legge l'elenco aggiornato dal repository GitHub (`main`, `site/public/free-models.json`), scelto dall'utente con il modulo di pubblicazione; vale la copia inclusa nell'app se GitHub non risponde o ha una data più vecchia.

**Cambiamento del 2027-01-02 (Impostazioni):** il modello fissato (`pinned`) e' diventato un ordine manuale (`order`) che vale per pool e riserve, con migrazione automatica; nuovi campi `excluded_providers` e `excluded_models`; comandi `free_models_set_order` e `free_models_set_provider_excluded`. Approvazione: lavagna `impostazioni-prototipo-completo` V2 e risposta dell'utente «procedi pure con l'implementazione completa» (2027-01-02). Implementazione fatta, verifica nell'app da fare (IMP-017).
