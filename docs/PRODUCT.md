# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Chi sviluppa con `omp` su più progetti insieme, con un agente per progetto e spesso più
agenti al lavoro in parallelo, otto ore al giorno alla stessa postazione. Il suo lavoro
è dare il prossimo compito, leggere e verificare ciò che l'agente produce, rispondere
quando l'agente lo chiama e passare da un progetto all'altro senza perdere il filo.

## Product Purpose

### Che cos'è

OMP Studio è il **guscio desktop attorno all'esperienza di `omp`**. Non è un editor con un
agente incollato dentro: è un gestore di workspace multi-progetto che tratta la sessione
dell'agente come cittadino di prima classe, e ci mette un editor accanto.

Una sola finestra, tre colonne flessibili:
- **Barra laterale**: File, Git e storico, Coda. Lo storico riunisce lavori, sessioni e commit; le conversazioni restano consultabili anche senza Git. Dal menu `…` si accede alle regole, alle skill, al diario e ai documenti del progetto. Il punto ambra indica una proposta di regola da valutare.
- **Centro**: Editor Monaco multi-modello (con visualizzatore diff affiancato, sintassi estesa, ripristino cursore/scroll), riquadro Browser che mostra riepilogo e screenshot delle azioni del tool `browser` dell'agente, Laboratorio prototipi frontend React 19 + Tailwind v4 come corsia del progetto con anteprima live e revisioni Git interne, Whiteboard per diagrammi Mermaid (`studio_diagram`), Anteprima prototipi UI HTML/SVG in sandbox isolata (`studio_preview`), e Task Editor a sezioni con ruoli, thinking effort, direttive speciali e allegati visivi.

In alto, la barra dei progetti permette lo switch istantaneo tra workspace con ordine manuale stabile o per priorità/MRU/alfabetico, badge numerico della coda e indicatore di stato reattivo per ogni agente. Sotto la barra c'è sempre la riga delle corsie, con la sola Principale se il progetto non ne ha altre: file, Git, editor e agente seguono il worktree selezionato e le altre corsie restano nel loro.

### I problemi che risolve

**1. Cambiare progetto senza costo mentale.** Con un agente per progetto e una finestra
per progetto, ricordare quale sessione gira in quale finestra è lavoro che ricade
sull'utente. Qui i progetti sono tessere stabili in barra: si clicca, le tre colonne si
ripopolano, la sessione di quel progetto è già lì dov'era.

**2. Sapere quanta quota AI resta, senza interrompere niente.** Chiedere l'usage
dall'interno di una sessione significa aprire un secondo terminale ed eseguire un
comando solo per leggere un numero. Qui l'usage sta dietro un'icona resiliente in barra
(con gestione degli stati offline e non autenticati), con dati reali da `omp usage --json`,
countdown al reset, trend 24h e raccomandazione modelli con protezione zero-cost.

**3. Non perdere il prossimo lavoro e orchestrare i task.** Ogni progetto ha una coda
persistita in `tasks.json`: si compone il task con il TaskEditor (impostando ruoli,
thinking effort, direttive speciali come Piano/Discussione/Minimale/Ricerca e screenshot allegati),
lo si riordina e lo si avvia quando l'agente torna in attesa. L'avvio può avvenire dalla
barra con il popup di anteprima rapida, dalla vista aggregata di tutte le code (`Ctrl+Alt+T`)
o automaticamente appena l'agente si libera se abilitato per quel progetto (`DECISIONS.md` Gate R12).

**4. Riprendere un lavoro interrotto in un click.** Riprendere a mano significa
ricordare il progetto, riaprire la cartella, riavviare l'agente, cercare la sessione
giusta in un elenco. Qui lo storico unifica `history.db` e i file su disco in un elenco
filtrabile e ricercabile full-text, riprendibile in-place con `/resume` nello stesso terminale
o con ricollegamento diretto nella GUI.

**5. Ispezionare modifiche, diagrammi e prototipi sul posto.** Verificare cosa ha fatto
l'agente non richiede un secondo strumento: il pannello Git apre il diff affiancato
nell'editor per qualsiasi file toccato (inclusi i commit recenti), i diagrammi Mermaid
generati via `studio_diagram` si aprono nella whiteboard centrale, e i prototipi UI
HTML/SVG creati via `studio_preview` si animano nella sandbox interattiva con switch del viewport.

**6. Primo avvio a zero attrito.** All'apertura su una macchina nuova, Studio guida
l'utente passo-passo: scarica e verifica SHA-256 di `omp` se mancante, imposta Git Bash,
installa il font Nerd per-utente e ospita il wizard di configurazione modelli/provider
di `omp` dentro una scheda terminale protetta, impostando la cartella dei repository con un click.

**7. Notifiche desktop per non restare bloccati.** Quando un agente richiede una risposta
o completa un task mentre l'app è in background, Studio invia notifiche toast native
(Windows/macOS) con AUMID registrato, aggiunge il pallino rosso/flash sulla barra delle
applicazioni Windows o il badge numerico con rimbalzo nel Dock di macOS, portando l'utente
direttamente al progetto attivo con un click.

**8. Testare e guidare il browser dell'agente direttamente a schermo (in sviluppo).** Obiettivo: quando l'agente usa il browser, la pagina compare nella colonna centrale nativa e interattiva, senza finestre esterne che rubano il fuoco; l'utente può prendere il controllo con mouse o tastiera e usare una modalità privata per credenziali e CAPTCHA, mentre l'agente pilota la stessa pagina con il tool `browser` standard e ne riceve il feedback. Oggi Studio mostra solo riepilogo e screenshot delle azioni dell'agente: la versione dal vivo richiede un runtime che l'`omp` pubblico non offre (`DECISIONS.md`, «Gate R23 sospeso»).

**9. Delegare un secondo lavoro senza sporcare il working tree che stai usando.** Un agente lungo o di manutenzione parte in una corsia isolata: worktree fratello, branch `omp/lane-*`, conversazione propria. Principale resta il tuo albero. L'integrazione nel branch di destinazione produce un commit unico per obiettivo, dal pulsante «Revisiona e integra» o su richiesta all'agente, e non tocca file che hai modificato nel branch di destinazione.

Le corsie si governano anche a parole. L'agente della Principale ha un tool per ogni gesto, ciascuno con la sua card in chat: apre una corsia worktree o un prototipo del Laboratorio con un obiettivo (`corsia_avvia`), ne legge lo stato, i file toccati e il riassunto lasciato dall'agente della corsia (`corsia_stato`, `corsia_risultato`), la integra, la chiude o la scarta, e consegna un prototipo alla Principale (`corsia_consegna`). L'agente non usa mai git per farlo: branch, worktree, commit e merge li fa Studio con gli stessi flussi dei pulsanti. Un merge pulito si integra da solo; con conflitti la corsia passa a te e si apre la revisione. Oltre il limite di agenti simultanei la richiesta va in coda e parte quando si libera un posto. Scartare lavoro mai integrato chiede sempre la tua conferma. Prima di un'operazione rischiosa l'agente ti chiede con una card «Operazione pericolosa, facciamo worktree?»: «No, resta su main» oppure «Crea nuovo worktree», e nessuna corsia nasce senza che tu lo sappia. Dentro una corsia l'agente puo' solo dire di aver finito (`corsia_fatto`) e leggere lo stato: una corsia non apre altre corsie.

**10. Esplorare e iterare UX/UI con frontend React reali senza sporcare il progetto.** Creare prototipi interattivi non richiede di alterare l'albero sorgente del progetto o di allestire toolchain esterne. Il Laboratorio è una corsia del progetto: il prototipo React 19 + Tailwind v4 vive in una cartella dell'app con Git interno, ogni richiesta diventa una revisione recuperabile e l'anteprima live si aggiorna a ogni modifica. L'agente del Laboratorio legge il progetto originale per riprenderne stile e componenti, ma scrive solo nel prototipo. Per chiedere una modifica basta indicarla: con «Punta» si clicca un elemento dell'anteprima, con «Riquadro» si circonda un'area, si aggiunge una nota e l'agente riceve file e riga di codice di ogni elemento più un fotogramma con i riquadri numerati, senza dover descrivere dove sta. Le bozze libere nascono senza progetto e si associano a uno in seguito.

**11. Governare i lavori senza entrare nell'editor di ogni progetto.** Companion 2.0 mostra una sola conversazione al centro e riunisce a destra domande, risposte da leggere, lavori in corso e task di tutti i progetti; i progetti fermi restano al fondo. Gli arrivi non sostituiscono ciò che stai leggendo: scegli tu quando cambiare argomento e puoi tornare alla risposta precedente con bozza e scorrimento conservati. Il campo superiore cattura nuove richieste nella coda, quello sotto la risposta invia un seguito nella stessa conversazione; «Avvia» fa partire una riga precisa senza spostare la lettura.

### Successo

Passare da progetto a progetto non richiede di ricordare
nulla; conoscere la quota residua non richiede di interrompere niente; il prossimo
prompt resta nella coda del progetto; riprendere una sessione di ieri richiede un click;
ispezionare il codice o un'anteprima avviene direttamente nel flusso di lavoro; un secondo agente non modifica i file che hai aperti finché non integri la sua corsia.

## Positioning

Il primo cittadino è la **sessione dell'agente per progetto**, non il file. Studio ospita
la TUI di `omp` intatta e le affianca una GUI che è un client di `omp --mode rpc-ui`:
rende quello che `omp` dichiara, senza reimplementare prompt, tool, approvazioni o
logica di modello. Le due superfici lavorano sulla stessa sessione.

### Anti-riferimenti

- **VS Code.** OMP Studio non deve diventarne un clone con meno funzioni. Se una feature
  esiste solo perché "VS Code ce l'ha", si taglia. Nessuna command palette generica,
  nessuna activity bar a otto icone, nessuna status bar con dodici widget. Vale anche
  per le impostazioni: esiste un centro impostazioni, non un albero di preferenze.
  Ogni voce deve rispondere a un attrito reale della giornata di lavoro — la barra dei
  progetti che si sposta sotto il mouse, il font troppo piccolo alle otto di sera — e
  quella che non lo fa non viene aggiunta.
- **Cursor / Windsurf / OpenCode Desktop.** Rimpiazzano la TUI dell'agente con una chat
  GUI che diventa l'unica interfaccia possibile, e con essa reimplementano prompt, tool
  e approvazioni. Questo resta il rifiuto: la GUI di Studio **affianca** la TUI, non la
  sostituisce, e non contiene logica di agente — è un client di `--mode rpc-ui` che
  rende quello che `omp` dichiara. Chi vuole la TUI la trova nella scheda accanto, sulla
  stessa sessione.
- **Zed.** Ottimo editor, ma resta un editor con una nozione di workspace da editor.
  Qui il primo cittadino è la sessione agente per progetto.

## Operating Context

Postazione desktop, luce artificiale, otto ore al giorno. Una parte dello schermo è la
conversazione con un agente che lavora (TUI o GUI), un'altra è codice. L'utente deve
sapere in mezzo secondo quale progetto è attivo, se l'agente sta lavorando o aspetta
lui, e quanta quota AI resta.

### Piattaforma

Desktop Windows 11 x64 (NSIS, WebView2), macOS su Apple Silicon (chip M, DMG, WebKit WKWebView) e Linux x64 (.deb, AppImage, WebKitGTK). Nessuna app mobile, nessun servizio ospitato dal progetto. L'app gira al 100% in locale e parla solo con il filesystem, con `git` e con `omp` installati sulla macchina. L'unica eccezione è facoltativa e spenta per default: il controllo remoto (Gate R44) si collega in uscita a un relay che l'utente ospita sul proprio server, e da lì una PWA sul telefono o nel browser segue e guida le sue macchine. Studio Remote serve a controllare e concludere il lavoro lontano dal computer e ad avviare lavori urgenti, non a riprodurre l'IDE: è pensata prima per il telefono, con un progetto per riga, chat leggibile, anteprime generate e coda gestibile (Gate R48). L'interfaccia è web dentro una WebView (Svelte 5 + Tauri): `Platform: web` indica il linguaggio di design, non un sito.

## Capabilities and Constraints

### Chat GUI e capacità del motore

La chat segue il motore della sessione: con omp 19.8.7 o successivo anche le
modifiche dei subagenti aggiornano subito le attività. La preferenza Fast
e la velocità effettiva non coincidono sempre: alcuni modelli sono sempre
veloci, altri non supportano il cambio. In Modelli → Ruoli si può permettere
ai subagenti di ragionare più a lungo del padre senza togliere il limite
massimo configurato.

La dettatura è disponibile nelle chat locali quando il motore offre il
riconoscimento vocale. Usa il microfono della macchina su cui stai scrivendo
e il servizio di trascrizione configurato in omp. Il testo resta in bozza:
interrompi per inserirlo, annulla per scartarlo. Il riepilogo locale, invece,
salva nella sessione un file con richieste e attività senza chiamare il modello
né accorciare la conversazione. Il file può contenere dati del progetto:
controllalo prima di condividerlo.

### Non-obiettivi

- **Non è un IDE generico.** Niente debugger complessi, build pipeline generiche, o
  marketplace di estensioni. L'editor, il diff Git, la whiteboard e la sandbox servono a
  leggere, validare e correggere quello che l'agente produce, non a sostituire l'ambiente
  di sviluppo principale.
- **Non sostituisce la TUI.** La TUI di `omp` gira in un terminale reale ad alte prestazioni
  (renderer Canvas, ConPTY/POSIX) e l'app non la interpreta, la ospita: resta intatta,
  scorciatoie comprese. Accanto a essa, la colonna destra offre la superficie GUI nativa
  che pilota `omp --mode rpc-ui`. Le due superfici sono alternative e cooperanti: un solo
  processo per corsia. Finché non apri una corsia secondaria il progetto ha soltanto Principale, e il passaggio Terminale/GUI riapre la **stessa** sessione di quella corsia con `--resume`.
  Studio non reimplementa l'agente: nessun client ACP verso terzi, nessuna logica di modello
  o prompt hardcoded dentro l'app.
- **Non è un generatore full-stack.** Il Laboratorio prototipi è dedicato all'esplorazione
  frontend in React + Tailwind v4 con dati simulati in-memory: non genera server applicativi,
  database, autenticazioni reali o integrazioni operative con backend di produzione.
- **Non è un servizio cloud né un dashboard di analytics.** Nessun server del progetto, nessun
  account obbligatorio oltre a quelli configurati in `omp`; il relay del controllo remoto è
  dell'utente e serve solo a raggiungere le sue macchine. L'usage risponde a "quanto resta e
  quando si resetta"; la sezione Statistiche mostra solo i numeri chiave che `omp` già
  registra in `stats.db` (Gate R46) e rimanda alla dashboard web di `omp` per tutto il resto.
  «Uso di Studio» conta solo in locale quali funzioni vengono usate, per decidere cosa
  migliorare (`docs/requisiti/uso-studio.md`): nessun invio, nessuna telemetria.

### Vincoli

- **Tema coerente.** Temi chiari e scuri sono ammessi, ma guscio e TUI devono
  sempre cambiare insieme: nessuna superficie chiara attorno a un terminale scuro
  o tema manuale diverso tra Studio e `omp`.
- **Il terminale non si "abbellisce".** Nessun padding decorativo dentro la viewport, nessun
  font proporzionale, nessuna reinterpretazione dei sedici colori ANSI. Il terminale è
  sacro: pixel-perfect e veloce.
- **Nessuna cattura di scorciatoie.** Ogni shortcut che l'app si prende è una shortcut
  rubata alla TUI. Il set di scorciatoie dell'app è deliberatamente minuscolo e vive su
  un modificatore che `omp` non usa.

## Brand Commitments

Nome: **OMP Studio**. Logo: il pi greco squadrato di omp, generato da
`scripts/generate-logo.mjs` (`npm run logo`) nei sorgenti di `assets/logo/`; il sistema
visivo è in `DESIGN.md`.

### Personalità

`omp` è uno strumento da officina, non un prodotto SaaS. Tre parole: **strumento,
silenzioso, preciso**.

- Il tono è quello di un banco di lavoro ben tenuto: tutto ha il suo posto, niente
  chiede attenzione se non serve.
- L'interfaccia è **cornice**, non contenuto. Il contenuto è la conversazione con
  l'agente (l'output ANSI nella TUI, la chat nella GUI) e il codice. La conversazione
  è il focus principale; il resto dell'app la accompagna.
- Densità alta senza affollamento: è uno strumento da otto ore, non una demo da trenta
  secondi.
- Zero celebrazione. Nessun "Welcome back", nessuna animazione che si fa notare due
  volte, nessun vuoto illustrato. Unica eccezione: il banner di omp nella chat vuota
  (lo stesso della TUI), animato solo la prima volta dopo l'avvio e poi fermo; mentre
  omp si avvia o una sessione si ricarica lo stesso banner, in fil di ferro, fa da
  stato di caricamento.
- L'unico momento in cui l'app alza la voce è quando una quota sta finendo: è l'unica
  informazione che ha diritto di interrompere.

## Evidence on Hand

- **Dati reali di `omp`:** `omp usage --json` (quote e reset), `history.db` e `stats.db`
  (storico e costi, aperti in sola lettura), `tasks.json` per progetto.
- **Riferimento visivo della chat:** prototipo Lab **CodeAgent Flow**
  (`.omp/lab/prototypes.json`, id `p-20260925-dyyhe6`) e banco `/chat-bench` in
  sviluppo, con gli scenari di `src/lib/agent/bench/scenarios.ts` e le registrazioni
  RPC reali in `test/fixtures/chat-v2/`.
- **Decisioni e piano:** `DECISIONS.md` (gate R1…R32), `PLAN.md`.
- **Assenze:** nessuna testimonianza, nessuna metrica d'uso, nessun dato sul numero di
  utenti. Non vanno inventati.

## Product Principles

1. **Il terminale è il contenuto, l'app è la cornice.** La viewport non viene mai
   decorata, sovrapposta né animata. Nessun overlay dell'app può coprirla mentre
   l'agente scrive.

2. **Lo switch di progetto cambia stanza, non naviga una pagina.** Le colonne non
   sfumano per intero e non c'è transizione di pagina: si muove l'indicatore di tessera
   attiva e si dissolve, in 300 ms, soltanto ciò che è davvero cambiato (righe nuove
   dell'albero, righe visibili di editor e chat, schede nuove). Il terminale e le
   etichette fisse non si muovono mai.

3. **Lo stato di un progetto si legge dalla tessera, sempre.** Tre stati dell'agente e
   non uno di più: inattivo, sta lavorando, aspetta te. Ogni tessera li porta anche
   quando il progetto non è a schermo — è l'informazione che manca a chi lavora con
   più agenti in parallelo, e giustifica l'intero progetto: il punto colorato dice
   che un agente è aperto, l'anello ambra che pulsa dice che aspetta te.
   Accanto a essi un solo dato che non è uno stato ma una quantità: quanti task
   attendono in coda. Questo vive **dentro la tessera aperta**, perché è un numero e
   un numero va letto, non intravisto: il totale su tutti i progetti sta nel chip
   «Coda» e l'elenco per progetto nel pannello della tessera. Lo stile del contatore
   (numero, numero più prontezza, puntino, niente) è una preferenza: chi vuole la
   tessera muta lo spegne.

4. **La sessione non muore mai per colpa della UI.** Cambiare progetto, ridimensionare,
   chiudere un pannello, collassare una colonna: nessuna di queste azioni può uccidere,
   riavviare o corrompere un PTY. La persistenza del processo è un invariante, non una
   feature.

5. **Il colore porta un significato.** Il colore distingue i progetti, marca il fuoco e
   la selezione, e riporta esiti e richieste di attenzione. Non decora. Le regole
   operative sono in `DESIGN.md`.

6. **Le tre colonne sono un sistema di priorità, non un layout fisso.** Il terminale / GUI è
   l'unica colonna che non si può nascondere. Albero/Git ed editor/anteprime si collassano con
   scorciatoie dedicate, e le larghezze sono per-progetto e persistenti.

7. **Niente stato inventato.** Ogni numero mostrato viene da una fonte reale di `omp`.
   Se un dato non è disponibile (es. provider non raggiungibile o offline), si mostra chiaramente
   lo stato di errore con opzione di riprova, mai un placeholder plausibile.

8. **Il costo di un errore dell'app deve essere zero.** OMP Studio non scrive dati distruttivi
   dentro `~/.omp` (deroghe controllate: `themes/omp-studio.json` per allineamento cromatico,
   `shellPath` in merge per Git Bash se assente e la raccolta dei propri log in `logs/`,
   Gate R26) e apre i database di `omp` in sola lettura
   rigorosa (`PRAGMA query_only = ON` e `SQLITE_OPEN_READONLY`). Nel caso peggiore l'app è un
   guscio chiuso attorno a dati intatti, recuperabili riaprendo `omp` da terminale.

9. **Accessibilità e precisione ergonomica.** Vedi § Accessibility & Inclusion.

## Accessibility & Inclusion

Nessuna informazione affidata al solo colore; contrasti conformi WCAG AA (>= 4.5:1),
supporto navigazione tastiera completa con roving tabindex, focus trap sui modali,
annunci `aria-live` per i cambi di stato asincroni e pieno rispetto di
`prefers-reduced-motion`.

## Origine e distribuzione

- Progetto personale di Maurizio Actis. La prima versione (0.1.0, 2026-07-30) è già il guscio multi-progetto per `omp`; il primo commit pubblico la riprende il 2026-07-31 [sessione 019fb1a4] [commit b997871].
- Pubblicato su GitHub (`Bodyes26/OMP-Studio`) con licenza MIT a nome di Maurizio Actis: il codice è pubblico ma il repository non accetta contributi esterni, chi vuole modificarlo fa una fork; le pull request esterne vengono chiuse in automatico [sessione 019fb378] [commit dc30218].
- Il repository pubblico non deve contenere riferimenti al lavoro o ai progetti interni dell'autore; gli appunti che non devono diventare pubblici vanno in `ricerca/`, esclusa da git [sessione 019fb378].
- Studio si sviluppa con `omp` dentro Studio stesso: ogni modifica si prova installando la build Nightly sull'app in uso [sessione 01a033e8].
- Distribuito come installer per Windows x64, macOS e Linux x64, con aggiornamenti dentro l'app su due canali, stabile e Nightly [commit 1d36d01] [commit 74b7357] [commit ba3354f].
