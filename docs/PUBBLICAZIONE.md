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
ha una 2.1.0.x; poi 2.0.0.4, 2.0.0.5…

Obiettivo: 5 minuti dalla richiesta all'aggiornamento in Studio, 7 al massimo (NLC-012).
Dal Mac `npm run nightly` fa tutto in parallelo:

1. controlli da pochi secondi, poi avvia su GitHub un run per Windows e uno per Linux;
2. compila il DMG mentre girano i test Rust su macOS; tipi, test JS e relay li esegue il
   gate del run cloud, sullo stesso commit;
3. con i test locali e il gate verdi pubblica DMG, `nightly.json` e tag, e Studio propone
   subito l'aggiornamento;
4. il run Windows, che aspettava il tag, aggiunge il suo installer. Lo script lo segue e
   termina con errore se Windows non esce.

Se un controllo fallisce non si pubblica nulla e i run vengono annullati. **Linux non
blocca** (NLC-013): nessuno aspetta il suo run e un errore si recupera alla Nightly dopo.
Il PC collegato compila Windows solo con `--remote` o se GitHub non accetta il run.
**Dal PC** lo stesso comando affida tutto al Mac collegato (NLC-017) e ne mostra il log. Solo
se il Mac non è disponibile il PC compila Windows da sé, in serie e più lentamente. Non
avviare `nightly.yml` a mano al posto dello script: i runner macOS a volte non arrivano.

**Un commit già bocciato non si rilancia** (NLC-016): lo script si ferma e indica il passo
fallito. Correggi e crea un commit nuovo; `--ignore-red` serve solo per un test instabile.
Ogni push su `main` esegue gli stessi controlli (`controlli-main.yml`, NLC-014): prima di
pubblicare guarda se l'ultimo è rosso. Gli avvisi di sicurezza sulle dipendenze fermano
soltanto la stabile (NLC-018).

**Niente doppioni** (NLC-019, NLC-020): se una Nightly già pubblicata contiene il commit
corrente (lo stesso commit o un suo discendente) e il suo manifest elenca gli installer
attesi (macOS `.dmg` e Windows `.exe`; Linux non blocca, NLC-013), `npm run nightly` esce
con successo dicendolo, senza ricompilare. Se manca uno degli installer attesi si
ripubblica per recuperarlo; `npm run nightly -- --republish` salta comunque il
raggruppamento. Se un'altra pubblicazione tiene il lock, il secondo comando attende e poi
rivaluta: pubblica solo se il proprio commit non è contenuto in quella pubblicata o se
quella è incompleta. Quando una Nightly è uscita da meno di due ore, valuta di raggruppare
i lavori successivi nella prossima invece di pubblicarne subito un'altra.

**La build contiene tutto il lavoro in attesa.** I lavori chiusi con l'opzione C («Commit e
push senza build») sono già su `main`, ciascuno con il suo commit. Le modifiche ancora nel
working tree, anche di altre chat, entrano nel commit di pubblicazione insieme al lavoro
corrente; se il working tree è pulito quel commit non serve. Prima di pubblicare:

- `git log --no-merges --oneline <ultima pubblicazione>..HEAD` per l'elenco dei lavori già
  committati: per la Nightly parti dal commit indicato nel `nightly.json` pubblicato, per la
  stabile dall'ultimo tag `v*`;
- `git status --short` (senza filtro di percorso) per vedere tutto ciò che entra;
- `npm run verify:nightly -- --quick`: versioni, spazi, icone, changelog, bundle di
  Studio Design, catalogo e setup di omp in pochi secondi. **Non eseguire prima il preflight completo**: la pubblicazione ripete
  tutti i controlli e si ferma da sola, quindi anteporlo aggiunge solo 5–9 minuti.
  Per diagnosi: `npm run verify:nightly`, con `--full` per ignorare le prove in cache.
  Se fallisce il catalogo o l'impronta del setup di omp consulta `docs/COMMANDS.md`
  (§ 3 e § 6); se fallisce un altro gate correggi la causa, senza cancellare test
  o forzare prove verdi.
- controlla che ogni voce di `[Unreleased]` corrisponda a codice presente e viceversa,
  confrontandola con i commit elencati sopra;
- escludi solo file estranei al progetto (segreti, dump, file temporanei come
  `.release-notes.md`): se un file ha dubbia natura, chiedi con `ask` prima di committare.
- il messaggio di commit riassume tutti i lavori inclusi, non solo l'ultimo.

Il riuso e locale in `.omp/cache/`, ignorato da Git: cambiamenti rilevanti,
prova corrotta o ambiente non classificabile obbligano alla verifica completa.
Il comando non committa e non pubblica. Il diario reale e le sessioni personali
non sono input dei test: si verifica la funzione Diario con fixture isolate.

```bash
# 1. Commit di tutte le modifiche rimaste nel working tree (salta se è pulito)
git status --short
git add -A
git commit -m "riepilogo di tutti i lavori inclusi"

# 2. Push su main
git push origin main

# 3. Build, verifiche e pubblicazione; attende anche l'installer Windows
npm run nightly

# 4. Verifica: gli asset si leggono dalla release per id. `gh release view` e
#    `releases/tags/nightly` servono un elenco in cache, indietro anche di decine di minuti.
gh api "repos/{owner}/{repo}/releases/$(gh api 'repos/{owner}/{repo}/releases/tags/nightly' --jq .id)" --jq '{name, prerelease, assets: [.assets[].name]}'
```

La verifica è completa quando la prerelease `nightly` contiene l'installer del sistema
operativo in uso (es. `.exe` su Windows) e `nightly.json`. Come riserva,
`gh workflow run nightly.yml --ref main` compila in cloud Windows e Linux, e in quel solo
caso Linux blocca Windows; il DMG manca fino alla Nightly successiva dal Mac, salvo
aggiungere `-f platforms=windows,macos,linux`. Con
`-f dry_run=true` lo stesso workflow compila e verifica senza pubblicare, e scalda le cache.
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
la Nightly, il rilascio include i lavori già su `main` e **tutte** le modifiche del working
tree. Prima del bump basta `npm run verify:nightly -- --quick` (rimando a
`docs/COMMANDS.md` se fallisce il catalogo o l'impronta del setup di omp): tutti i gate
li esegue `release:macos`, senza riusare quelli della Nightly:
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

# 4. Push di main, build cloud e DMG in parallelo, bozza su GitHub, tag
npm run release:macos
```

Non inviare il tag a mano: `npm run release:macos` lo fa per ultimo. Lo script:

1. controlla che il working tree sia pulito, che il tag locale punti a HEAD e che `main`
   contenga quello di GitHub, poi esegue i controlli rapidi;
2. invia `main` e avvia `release.yml` per quel commit;
3. esegue su macOS tipi, test JS, relay, poi test e lint Rust insieme alla compilazione del
   DMG universale (`aarch64` + `x86_64`), con la versione di Rust fissata in `release.yml` e
   il certificato Apple del portachiavi;
4. verifica versione, commit, architetture, firma e Team ID (`scripts/verify-macos-dmg.mjs`);
5. carica in una **bozza** il DMG e `macos.json`, l'esito delle verifiche legato al suo
   SHA-256, e per ultimo invia il tag.

Se un passo fallisce il tag non parte, il run viene annullato e non c'è una release pubblica.
`main` contiene però già il commit di rilascio: correggi, ricrea il tag se il commit cambia
e rilancia; il DMG della bozza viene sostituito.

Nel frattempo `.github/workflows/release.yml`, su GitHub Actions:

- compila il NSIS `.exe` per Windows x64 e `.deb` e `.AppImage` per Linux x64;
- esegue il gate frontend e i test e lint Rust su Windows e Linux;
- aspetta tag e DMG, poi confronta `macos.json` con versione, commit e SHA-256;
- pubblica la release, con note e `SHA256SUMS.txt`, solo se tutto è verde.

Un tag inviato a mano non avvia più nulla: il workflow deve girare su `main`, perché le
cache salvate sotto un tag non sono leggibili dalla release successiva. Le tiene calde
`.github/workflows/cache-release.yml`.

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
