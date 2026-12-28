# Pubblicazione

Procedura completa per Nightly e release stabile. Si legge **solo quando l'utente ha
scelto di pubblicare** (protocollo in `AGENTS.md` §2); regole e divieti sempre validi
stanno in `AGENTS.md`.

## Nightly (predefinita)

La Nightly pubblica il commit corrente di `main` senza modificare i quattro file
di versione e senza chiudere `[Unreleased]`. Il numero è progressivo sull'ultima stabile:
con la 2.0.1 le Nightly sono 2.0.1.1, 2.0.1.2… (`2.0.2-nightly.2` nei file), una più di
quella pubblicata, e ripartono da 1 a ogni stabile, patch o minor che sia (AGG-011).
Eccezione dopo la 2.0.0: la prossima è 2.1.0.3, il ponte che insegna il nuovo ordine a chi
ha una 2.1.0.x; poi 2.0.0.4, 2.0.0.5… La compilazione avviene in locale
per il sistema operativo in uso, sfruttando la cache di Cargo e Vite ed evitando
i tempi di attesa della doppia build in cloud.

**La build contiene tutto il lavoro parcheggiato.** Scegliere Nightly alla fine di un
lavoro significa pubblicare lo stato completo del working tree: ogni modifica
parcheggiata in precedenza (opzione C, anche da altre chat) entra nello stesso
commit, push e build, insieme al lavoro corrente. Prima del commit:

- `git status --short` (senza filtro di percorso) per vedere tutto ciò che entra;
- verifica sull'intero insieme, non solo sull'ultimo lavoro: `npm run verify:nightly`.
  Il preflight prepara i file generati una volta, sovrappone i controlli indipendenti
  e riusa solo verifiche riuscite con input identici. Non anteporre la vecchia
  sequenza check/test/catalogo/Cargo: il publisher rivalida gli input automaticamente.
  Per diagnosi o per forzare tutti i gate: `npm run verify:nightly -- --full`.
  Se fallisce il catalogo o l'impronta del setup di omp consulta `docs/COMMANDS.md`
  (§ 3 e § 6); se fallisce un altro gate correggi la causa, senza cancellare test
  o forzare prove verdi.
- controlla che ogni voce di `[Unreleased]` corrisponda a codice presente e viceversa;
- escludi solo file estranei al progetto (segreti, dump, file temporanei come
  `.release-notes.md`): se un file ha dubbia natura, chiedi con `ask` prima di committare.
- il messaggio di commit riassume tutti i lavori inclusi, non solo l'ultimo.

Il riuso e locale in `.omp/cache/`, ignorato da Git: cambiamenti rilevanti,
prova corrotta o ambiente non classificabile obbligano alla verifica completa.
Il comando non committa e non pubblica. Il diario reale e le sessioni personali
non sono input dei test: si verifica la funzione Diario con fixture isolate.

```bash
# 1. Commit di tutte le modifiche del working tree (lavori parcheggiati inclusi)
git status --short
git add -A
git commit -m "riepilogo di tutti i lavori inclusi"

# 2. Push su main
git push origin main

# 3. Build locale e aggiornamento prerelease GitHub
npm run nightly

# 4. Verifica: gli asset si leggono dalla release per id. `gh release view` e
#    `releases/tags/nightly` servono un elenco in cache, indietro anche di decine di minuti.
gh api "repos/{owner}/{repo}/releases/$(gh api 'repos/{owner}/{repo}/releases/tags/nightly' --jq .id)" --jq '{name, prerelease, assets: [.assets[].name]}'
```

La verifica è completa quando la prerelease `nightly` contiene l'installer del sistema
operativo in uso (es. `.exe` su Windows) e `nightly.json`. Per compilare la matrice
multipiattaforma completa in cloud è sempre possibile avviare manualmente
`gh workflow run nightly.yml --ref main`.
## Release stabile

**Prima del bump, immagini delle novità (AGG-005).** Scegli in `[Unreleased]` i cambi
visivi importanti e proponi all'utente con `ask` quali mostrare con un'immagine o una
breve animazione. Quelle approvate vanno in `assets/novita/` (WebP, PNG o GIF) e si
collegano in fondo alla voce, nelle due lingue, con
`<!-- immagine: assets/novita/nome.webp -->`. Una voce senza immagine è valida.

```
npm run release -- --check          # valida allineamento perfetto dei 4 file di versione
npm run release -- 0.2.0            # bump dei 4 file + chiude [Unreleased] nei due changelog
node scripts/release.mjs --notes    # note bilingui dell'ultima versione rilasciata
```

Quando l'utente richiede o conferma il rilascio, l'agente esegue la pipeline. Come per
la Nightly, il rilascio include **tutte** le modifiche del working tree, parcheggiate
comprese (per la stabile eseguire `npm run verify:nightly -- --full`, con rimando
a `docs/COMMANDS.md` se fallisce il catalogo o l'impronta del setup di omp; nessun
riuso dei gate della Nightly):
```bash
# 1. Bump versioni e chiusura changelog
npm run release -- 0.2.0

# 2. Estrazione note di release
{ echo v0.2.0; echo; node scripts/release.mjs --notes; } > .release-notes.md

# 3. Commit di tutto il working tree e tag, senza push
git status --short
git add -A
git commit -m "release: v0.2.0"
git tag -a v0.2.0 --cleanup=verbatim -F .release-notes.md

# 4. DMG universale su questo Mac, bozza su GitHub, push di main e tag
npm run release:macos
```

Non inviare il tag a mano: `npm run release:macos` lo fa per ultimo. Lo script:

1. controlla che il working tree sia pulito, che il tag locale punti a HEAD e che `main`
   contenga quello di GitHub;
2. compila il DMG universale (`aarch64` + `x86_64`) con la versione di Rust fissata in
   `release.yml` e lo firma con il certificato Apple del portachiavi;
3. verifica versione, commit, architetture, firma e Team ID (`scripts/verify-macos-dmg.mjs`);
4. carica il DMG in una **bozza** della release e invia insieme `main` e il tag.

Se un passo fallisce il tag non parte e non c'è nulla di pubblico: correggi, ricrea il tag
se il commit cambia e rilancia; il DMG della bozza viene sostituito.

Il tag avvia `.github/workflows/release.yml`, che su GitHub Actions:

- compila il NSIS `.exe` per Windows x64 e `.deb` e `.AppImage` per Linux x64;
- esegue il gate frontend e i test e lint Rust su Windows, macOS e Linux;
- scarica il DMG dalla bozza e ripete le verifiche del punto 3 contro il commit del tag;
- pubblica la release, con note e `SHA256SUMS.txt`, solo se tutto è verde.

L'agente attende il workflow e controlla con `gh release view v0.2.0 --json isDraft,assets,url`
che la release sia pubblica e che gli installer siano presenti.

Preparazione del Mac, una volta sola: `rustup` con la toolchain e i due target (se mancano,
lo script stampa il comando esatto; il Rust di Homebrew non compila per Intel e non viene
toccato) e il certificato «Apple Development» nel portachiavi.

Prova senza pubblicare: `npm run release:macos -- --build-only` compila e verifica il DMG in
`.omp/cache/release-macos/`; il workflow in «Solo build» compila Windows e Linux.

Per riparare una release: se vanno rifatti solo Windows e Linux, avvia il workflow
indicando il tag (`gh workflow run release.yml --ref main -f tag=v0.2.0`) e il DMG già
caricato viene riverificato. Per rifare anche il DMG, con HEAD sul commit del tag, lancia
`npm run release:macos`: lo sostituisce e avvia il workflow. Le release fino alla 2.0.1 non
contengono questi script: si riparano con il loro workflow, che compila tutto in cloud
(`gh workflow run release.yml --ref v2.0.1 -f tag=v2.0.1`).

Le note si estraggono con `node scripts/release.mjs --notes`, **non** con
`npm run release -- --notes`: npm aggiunge il proprio banner allo stdout e finirebbe
dentro il messaggio del tag. Il tag va creato con `--cleanup=verbatim`: senza, git
toglie le righe che iniziano con `#`, cioè tutti i titoli delle note (`## Italiano`,
`### Added`…). Il workflow prende comunque le note dal changelog e usa il messaggio
del tag solo come ripiego.
Le voci di changelog sono **rivolte all'utente finale**: cosa cambia per chi usa
l'app, non quali file sono stati toccati. Una riga per cambiamento,
all'imperativo/indicativo presente, in italiano in `CHANGELOG.md` e in inglese in
`CHANGELOG.en.md`. Ogni voce comincia con `**Area: Titolo** — `: le aree ammesse sono in
`CHANGELOG_AREAS` (`scripts/release.mjs`) e il rilascio rifiuta le voci senza. Le note di release estratte da `--notes` contengono entrambe le
lingue, sotto le intestazioni `## Italiano` e `## English`.
