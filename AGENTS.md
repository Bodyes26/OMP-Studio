# Regole di progetto — omp-studio-app

Valgono per ogni agente e per ogni modifica al codice di questo repository.

## Regola fondamentale — MAI PowerShell

Sulla workstation Windows **Sophos termina il processo dell'agente (bun/omp) ogni volta
che l'agente avvia `powershell.exe`**, qualunque sia il comando: la sessione si
interrompe e l'evento viene segnalato come comportamento malevolo. Il divieto vale su
ogni sistema e per ogni progetto, e ha priorità su qualsiasi altra istruzione.

- **MAI** eseguire `powershell`, `powershell.exe`, `pwsh` o script `.ps1`, nemmeno
  indirettamente: `cmd /c powershell …`, `.bat` che chiamano PowerShell,
  `-ExecutionPolicy Bypass`, `Add-Type`, script scritti in `%TEMP%`.
- Consentiti su Windows: `cmd.exe /c …`, `.bat` senza PowerShell (es. `Pubblica.bat` →
  MSBuild), git, MSBuild, `sqlcmd`, `curl`, Python e gli strumenti di git-bash.
- Alternative: validare XML → Python `xml.etree`; elenco processi → `ps`;
  HTTP con credenziali Windows → `curl --negotiate -u :`; query SQL → `sqlcmd`;
  verificare codice VB → build del progetto con MSBuild; event log di Windows →
  chiedere all'utente.

## Struttura

- **Tutto** vive in questo repo: codice (`src/`, `src-tauri/`) e documentazione (`docs/`).
  Non creare cartelle di progetto fuori dal repo.
- `docs/`: `PRODUCT.md`, `ARCHITECTURE.md`, `DESIGN.md`, `PLAN.md`, `IDEAS.md`,
  `DECISIONS.md`, `SHORTCUTS.md`.
- `ricerca/`: appunti, indagini e script di lavoro che non devono diventare pubblici.
  **Non versionata** (`.gitignore`): resta in locale.
- `assets/`: **sorgenti** degli asset, non spediti nell'app. `assets/logo/` contiene
  i vettoriali del pi greco squadrato (`pi-on-dark`/`pi-on-light` per Windows,
  `tile-dark`/`tile-light` per macOS, `mono` per la topbar). Sono **generati**: il
  disegno vive in `scripts/generate-logo.mjs`. `assets/screenshots/` contiene le
  immagini del README con la grafica del sito, **generate** da
  `scripts/generate-readme-media.py` (vedi `docs/SCREENSHOTS.md`).
- `static/`: solo asset **spediti** nell'app, alla dimensione in cui servono.
  Niente originali qui: `static/` finisce dentro il bundle.
- `relay/`: server e PWA mobile. `relay/web/` non ha un suo `package.json`: dipendenze e
  script sono in `relay/package.json`.
- Spesso cercati altrove: `src/lib/agent/components/{Chat,Composer}.svelte`,
  `src/lib/editor/Editor.svelte`, `src/lib/backend/link.svelte.ts`.
- `site/`: sito di presentazione (Astro con isole Svelte 5), progetto npm separato con le
  sue dipendenze. Cloudflare Pages lo compila con root directory `site/`, `npm run build`,
  uscita `dist/`. Versione e installer arrivano dall'ultima release stabile al momento
  della build. Il workflow di rilascio lo ricompila con il segreto
  `CLOUDFLARE_PAGES_DEPLOY_HOOK`. Il sito mostra solo ciò che Studio fa oggi
  (`DECISIONS.md`, «Sito web di presentazione»).

### Asset: regole

- Prima di aggiungere un'immagine a `static/`, guarda a quale dimensione viene
  mostrata e generala a quella dimensione (con un margine 3x per il DPI scaling).
  Il logo della barra superiore non è un'immagine: è `src/lib/ui/BrandMark.svelte`,
  quattro rettangoli SVG in `currentColor` che seguono il tema.
- Le icone dell'applicazione si rigenerano tutte con `npm run logo`
  (`scripts/generate-logo.mjs`): sorgenti in `assets/logo/`, `icon.ico`, `icon.icns`,
  PNG di `src-tauri/icons/`, icone di finestra in `src-tauri/icons/window/` e
  `static/favicon.png`. **Non usare `npm run tauri -- icon`** per le icone: scala un solo
  sorgente, mentre Windows (pi senza riquadro, ridisegnato sulla griglia dei pixel
  sotto i 64px) e macOS/Linux (pi su riquadro arrotondato) hanno disegni diversi.
- `bundle.icon` è diviso per piattaforma: `tauri.conf.json` elenca il set con riquadro
  (macOS, Linux), `tauri.windows.conf.json` solo `icon.ico`. In `src-tauri/icons/`
  stanno solo quei file più `window/`, le due PNG che `src-tauri/src/window_icon.rs`
  alterna a runtime secondo il colore della taskbar di Windows.
- Lo sfondo della finestra del DMG macOS è `src-tauri/dmg/background.tiff` (800x440 e
  1600x880 nello stesso file), collegato in `tauri.macos.conf.json`. È **generato**:
  `python3 scripts/generate-dmg-background.py` (solo macOS, numpy e Pillow) dalla foto e
  dalla maschera in `assets/dmg/`. Le posizioni delle icone nella configurazione e il
  riquadro del cubo nello script valgono per questa foto: se cambia, vanno rimisurati.
  Finder mostra le barre di scorrimento se un'icona sta a meno di circa 170 punti dal
  bordo destro, e l'altezza della finestra include i 32 punti della barra del titolo.

## 1. Ogni modifica va controllata con git

Prima di toccare un file:

```
git status --short <percorsi che toccherai>
git diff -- <percorsi che toccherai>
```

Il working tree contiene **spesso modifiche non committate dell'utente**. Regole:

- NON usare `git stash`, `git checkout --`, `git restore`, `git reset` su file con
  modifiche non committate: cancellano lavoro dell'utente. Se serve confrontare col
  passato, usa `git show HEAD:<file>` e leggilo, senza toccare il working tree.
- Sui rami diversi da `main`, commit e push sono sempre autorizzati e obbligatori (§2).
  Su `main` non committare né fare push senza richiesta esplicita. Non creare tag
  senza richiesta esplicita su nessun ramo. Fuori dalla pubblicazione, mai
  `git add -A`/`git commit -a`: elenca i percorsi esatti (`git add <file1> <file2>`).
  **Eccezione — pubblicazione (Nightly o stabile)**: il commit include **tutte** le
  modifiche ancora presenti nel working tree, anche di lavori precedenti o di altre
  chat, non solo il lavoro corrente. Vedi §3.
- A fine lavoro mostra `git status --short` e `git diff --stat` dei soli file toccati,
  così la modifica è ispezionabile.

## 2. Fine lavoro: decide il ramo attivo

Controlla il ramo con `git branch --show-current`. La regola vale anche nelle corsie
e nei worktree, e anche per modifiche di sola documentazione o tooling.

- **Qualunque ramo diverso da `main`: sempre commit e push sul ramo corrente, senza
  chiedere conferma.** Dopo le verifiche mirate e il changelog quando dovuto, committa
  solo le modifiche del lavoro svolto e inviale al ramo remoto omonimo (al primo push:
  `git push -u origin <ramo>`). Per la suite completa, clippy e tutti i test Rust sui
  rami preferisci `npm run verify:cloud` (gira nel cloud a ogni push e riporta solo gli
  errori) invece di eseguirli in locale. Non proporre le opzioni A–D del punto 3. Nessuna
  build, pubblicazione, modifica di versione o tag. Non fare merge e non inviare
  modifiche a `main`: a lavoro concluso sarà Studio a proporre all’utente il merge
  su `main`. Se il push fallisce, segnala il problema senza forzarlo.
- **Solo su `main`** si applicano la scelta di pubblicazione dei punti 3–4 e il §3.
- Se il comando non restituisce un nome (`HEAD` scollegato), non scegliere un ramo
  di destinazione per conto dell’utente.

La versione è in **quattro file** che devono restare allineati:
`package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`.
Non modificarli a mano: usa `npm run release -- <versione>`.

Il changelog è bilingue e vive in **due file allineati**: `CHANGELOG.md` (italiano)
e `CHANGELOG.en.md` (inglese), stesso formato *Keep a Changelog*, stessa sequenza
di heading di versione. La sezione `## [Unreleased]` è il **parcheggio**: ogni
lavoro finito ma non ancora rilasciato si annota lì subito, **in entrambe le
lingue**, con la sua voce. `npm run release -- <versione>` rifiuta il bump se una
delle due è vuota o se la versione esiste già in uno dei due file.

### Protocollo obbligatorio a fine di ogni modifica al codice

1. A fine lavoro esegui `npm run verify:changed`: sceglie test, tipi, Cargo e controlli di
   versione/changelog dai file cambiati (`--list` mostra il piano). Non ripetere controlli
   già verdi sullo stesso contenuto (`npm run check` e `npm test` riusano l'ultimo esito
   verde; `--force` li riesegue).
2. Aggiungi la voce sotto `## [Unreleased]` nella categoria giusta
   (`Added`, `Changed`, `Fixed`, `Removed`) sia in `CHANGELOG.md` sia in `CHANGELOG.en.md`,
   nel formato `- **Area: Titolo breve** — testo (ID).` La finestra Novità filtra per area:
   le aree ammesse, nelle due lingue, sono `CHANGELOG_AREAS` in `scripts/release.mjs`.
   Se la voce descrive un'impostazione, aggiungi in fondo la destinazione di «Mostrami»,
   per esempio `<!-- mostra: settings/capture -->`.
3. **Solo su `main`: chiedi all'utente cosa pubblicare usando sempre il tool `ask`** (MAI solo come testo in chat), proponendo le opzioni nell'ordine:
   - **A — Pubblica Nightly (predefinita)** (`data-recommended`): non cambia la versione stabile e
     lascia il changelog in `[Unreleased]`. L'agente committa **tutte** le
     modifiche del working tree (lavoro corrente e lavori mai committati),
     esegue il push su `main`, esegue `npm run nightly` (build locale
     rapida per l'OS in uso) e verifica la prerelease `nightly` con installer e
     `nightly.json`. Se una Nightly è stata pubblicata da meno di due ore, proponi di
     raggruppare i lavori nella prossima (per esempio opzione C) invece di pubblicarne
     subito un'altra, salvo richiesta esplicita dell'utente.
   - **B — Rilascia stabile ora**: bump della versione indicata (per un fix:
     patch, es. `1.1.0 → 1.1.1`). L'agente esegue autonomamente bump, commit di
     tutte le modifiche rimaste nel working tree, tag annotato, push e verifica
     degli installer pubblicati.
   - **C — Commit e push senza build**: il lavoro resta in `[Unreleased]` e uscirà con la
     prossima Nightly o stabile. L'agente crea un commit dedicato con le sole modifiche di
     questo lavoro, voci dei due changelog comprese, ed esegue il push su `main`. Nessuna
     build, pubblicazione, modifica di versione o tag. Il messaggio dice cosa cambia, con
     gli ID dei requisiti: serve a ricostruire il changelog alla pubblicazione. Se un file
     contiene anche modifiche di altri lavori (spesso i changelog), committa solo le
     proprie righe. Se il push fallisce, segnala il problema senza forzarlo.
   - **D — Versione stabile specifica**: l'utente indica il numero (o tramite opzione libera del tool `ask`); alla
     conferma l'agente esegue l'intera pipeline fino alla verifica degli
     installer pubblicati.
   `ask` riceve un modulo HTML: un gruppo di radio con le quattro opzioni e l'attributo
   `data-recommended` sulla **A**, che la consiglia senza preselezionarla. Se l'utente ha
   già detto cosa fare (es. «commit e push»), esegui quello senza chiedere di nuovo.
   Includi sempre la bozza della voce di
   changelog e l'indicazione che Nightly non chiude `[Unreleased]`.
4. **Solo su `main`:** non fare mai commit, push o bump senza risposta esplicita. Se l'utente non
   risponde, il lavoro resta nel working tree e in `[Unreleased]`, senza commit.
### Criteri di numerazione delle versioni stabili

| Tipo di lavoro | Bump |
|---|---|
| Correzioni, prestazioni e ritocchi che non cambiano il modo di lavorare | patch (`2.0.0 → 2.0.1`) |
| Nuove funzioni e cambiamenti compatibili | minor (`2.0.0 → 2.1.0`) |
| Incompatibilità che richiedono una migrazione o trasformazione complessiva del modo di lavorare | major (`2.x → 3.0.0`), solo su scelta esplicita dell'utente, motivata in `docs/DECISIONS.md` |
| Solo documentazione, tooling, script di build | nessun bump, nessuna voce di changelog |

Il solo obbligo di allineare la versione sui computer collegati non giustifica una major.
Le Nightly usano l'ultima stabile con un progressivo, es. 2.0.0.5 (AGG-011).

## 3. Pubblicazione (solo su `main`)

**Prima di pubblicare leggi per intero [docs/PUBBLICAZIONE.md](docs/PUBBLICAZIONE.md)**:
contiene comandi, preflight e verifica degli installer per Nightly e stabile. Non serve
leggerlo per gli altri lavori. Valgono sempre queste regole:

- Si pubblica solo dopo la risposta esplicita dell'utente (§2).
- Nightly e stabile includono i lavori già su `main` (opzione C) e **tutte** le modifiche
  del working tree. Controlla `git status --short` senza filtri ed escludi solo file estranei al
  progetto (segreti, dump, temporanei); nel dubbio chiedi con `ask`.
- La Nightly non cambia i file di versione e non chiude `[Unreleased]`.
- Prima del commit esegui solo `npm run verify:nightly -- --quick`: i gate completi li esegue
  la pubblicazione, in parallelo alla build. Se fallisce correggi la causa, senza cancellare
  test o forzare prove verdi.
- Linux non blocca la Nightly: se la sua build fallisce o non parte, si recupera alla prossima.
- La pubblicazione è finita solo quando gli installer sono verificati nella release.
- Le voci di changelog sono rivolte a chi usa l'app: cosa cambia, non quali file. Una riga
  per cambiamento, in italiano in `CHANGELOG.md` e in inglese in `CHANGELOG.en.md`.

## 4. Convenzioni di codice

- Commenti in italiano, senza accenti nei file `.ts`/`.rs` già esistenti che li evitano;
  spiegano il **perché**, non il cosa.
- Svelte 5 con rune (`$state`, `$derived`, `$effect`, `$props`). Niente `onMount` per
  agganciare nodi DOM condizionali: usa un `$effect` sul nodo (vedi `src/lib/editor/Editor.svelte`).
- Stack di font per canvas (xterm, Monaco) sempre **letterali**: `var(--font-mono)`
  non viene risolto in `ctx.font`.
- Verifica prima di dichiarare fatto: i controlli del §5 per ciò che hai modificato e uno smoke test reale del percorso.

## 5. Comandi canonici di build, verifica e ambiente (usare npm)

Il progetto si sviluppa su macOS e Windows: controlla il sistema in uso prima di applicare le regole specifiche. I comandi npm e cargo qui sotto valgono su entrambi.

- **Ovunque**: forward slash `/` nei percorsi, mai PowerShell.
- **Solo Windows**: evitare variabili `%VAR%` e comandi interni CMD come `dir /s`; vale la regola sul file locking più sotto.
- **Solo macOS**: DMG e relativo sfondo si generano solo qui.

Comandi:

- **Frontend — Controllo tipi**:
  `npm run check`; solo errori: `npm run check -- --threshold error`; `--force` ignora la cache. Non usare `npx svelte-check`: salta `svelte-kit sync`.
- **Verifica dai file cambiati**:
  `npm run verify:changed` (con `--list` stampa il piano senza eseguirlo): confronta con il
  merge-base di `origin/main` più il working tree e lancia una volta sola test, tipi, Cargo e
  controlli di versione/changelog necessari. Sui rami, per suite completa, clippy e tutti i
  test Rust preferisci `npm run verify:cloud` dopo il push invece di eseguirli in locale; non
  ripetere controlli già verdi sullo stesso contenuto.
- **Frontend — Compilazione produzione**:
  `npm run build`.
- **Smoke test e unit test**:
  un file: `npm test -- --file nome.test.ts` (ripetibile; con `--prepared` salta la preparazione già fatta). Suite completa: `npm test`. Non invocare `node --test` sui file `.ts`.
  Script di prova che importano `src/`: `node --import ./test/register-alias.mjs prova.mts`, altrimenti alias e sintassi TypeScript falliscono.
- **omp**: non è nel PATH; su macOS usa `~/.omp/bin/omp`.
- **Backend Rust**:
  `cargo check --manifest-path src-tauri/Cargo.toml` per verificare la compilazione.
  `cargo test --manifest-path src-tauri/Cargo.toml` per i test unitari.
  **Non eseguire `cargo fmt --check` globale**: il workspace `src-tauri` contiene file preesistenti con stili disallineati; eseguire rustfmt solo sui file specifici modificati.
- **Tauri CLI e divieto di seconda istanza**:
  Usare lo script npm delegato: `npm run tauri -- <comando>` (es. `npm run tauri -- build`). Non usare `npx tauri` (fallisce in ambiente Windows/Bun).
  **MAI lanciare `npm run tauri -- dev`, `cargo run` o eseguire `omp-studio-app.exe`**: l'utente sta già lavorando in Studio e una seconda istanza gli ruba il focus mentre scrive. Per verificare le modifiche usare esclusivamente `npm test`, `npm run check`, `cargo test`, o al più Vite nel browser (`npm run dev`), mai il binario desktop completo.
- **File locking Windows**:
  Non tentare di eliminare o sovrascrivere file `.exe` o artefatti di build mentre l'applicazione OMP Studio o altri processi correlati sono in esecuzione.
- **Timeout, da impostare subito nel tool bash**: un comando interrotto si ripete da capo.
  - `timeout: 3600` per `npm run nightly`, `npm run release:macos`, `npm run verify:cloud` e
    l'attesa di un run cloud (`gh run watch <id> --exit-status --interval 30`, non un ciclo di `sleep`).
  - `timeout: 1200` per `npm run verify:nightly` e per `cargo test` senza filtro: su Windows
    l'antivirus (Sophos) rallenta centinaia di processi `git.exe`.
- **Un solo comando pesante alla volta** (`npm run check`, `npm test` completo, `cargo …`, build):
  il Mac ha 8 GB di RAM e sovrapposti durano dal 20 al 50% in più. I subagenti non li lanciano:
  provano al massimo i test dei propri file, e il principale esegue i controlli una volta alla fine.
- **Spazio su disco**: `npm run prune:target` toglie da `src-tauri/target` ciò che Cargo non usa più;
  parte da solo con `npm run verify:nightly`. Non cancellare tutta la cartella: costringe a
  ricompilare ogni dipendenza.

## 6. Continuità e deleghe

- **Non fermarti a ogni passo**: approvato un lavoro a più passi, portalo alla fine senza aspettare un «procedi». Raccogli le domande aperte in un solo modulo `ask`, non una alla volta né in chat. Restano obbligatorie le conferme previste da queste regole.
- **Fai direttamente** letture di file noti, ricerche mirate e lavori su un solo problema, anche se toccano più di 2 file: delegare la semplice lettura o localizzazione costa più di quanto risparmia.
- **Delega a subagenti `scout`** (tool `task`) solo indagini ampie, su un sottosistema sconosciuto o divisibili in almeno due filoni indipendenti; lanciali insieme e intanto prosegui il lavoro diretto.
- Lo scout restituisce un estratto compatto con `file:riga`. La sintesi e le decisioni restano al modello principale, che verifica le prove prima di farle proprie.
- In modalità discussione/pianificazione architetturale, non eseguire script di documentazione grafica (`impeccable`, `ui-ux-pro-max`) se non espressamente richiesto.

## 7. Requisiti delle funzioni e tracciabilità

- **Prima di progettare, implementare, rifondare o rivedere una funzione**, leggere il suo registro in `docs/requisiti/<funzione>.md` se presente; per il Laboratorio è `docs/requisiti/laboratorio.md`. Per una nuova funzione, registrare i requisiti concordati prima del codice. `ricerca/` resta per appunti locali, non per l'unica copia dei requisiti.
- **Registro:** ogni requisito ha un ID stabile, una citazione datata dell'utente (o il riferimento alla proposta approvata), uno scenario concreto e uno stato: attivo, sostituito da un altro ID, oppure rimosso con data e conferma. Tenere separati approvazione, implementazione e verifica: una spunta nel piano non è prova. Registrare per ogni verifica data, scenario, risultato e riferimento alla prova.
- **Cutover:** prima di rifondare o ridurre una funzione, presentare una tabella `ID → mantenuto / spostato / rimosso`, con destinazione o motivazione. Ogni rimozione richiede una domanda dedicata con `ask` e una risposta esplicita; l'approvazione generica del piano non la sostituisce. Conservare la storia degli ID rimossi o sostituiti.
- **Verifica:** chiudere un requisito solo dopo aver eseguito il suo scenario sul percorso reale. «Può leggere il progetto» non dimostra «conosce il progetto». Verificare il caso d'uso che motiva la funzione, non soltanto un esempio generico o il collegamento fra componenti.
- **Piano e rilascio:** indicare gli ID nei passi operativi e, quando cambia un comportamento registrato, nelle relative voci di changelog. Ogni voce `Removed` impone il confronto con il registro e con la conferma della rimozione. Aggiornare il registro insieme al cambiamento, senza cancellare i requisiti non ancora soddisfatti.
