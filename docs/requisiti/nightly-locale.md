# Nightly locale — registro dei requisiti

## Ambito e fonti

Obiettivo: ridurre il tempo dalla modifica alla disponibilita dell'installer Nightly locale Windows, comprese le verifiche che precedono `npm run nightly`. Non ottimizzare le build cloud degli altri OS, non modificare Sophos e non ridurre implicitamente la copertura. Estensione esplicita 2026-12-15: nuovo incarico cloud per accelerare anche il run GitHub della build per l'altro sistema operativo, senza rimuovere funzionalita' all'applicazione (vedi NLC-011).

Fonti utente, 2026-11-05, sessione corrente:
- **F1:** «la build nightly a fare tutti i test che fa ci mette veramente una vita»; «preparare degli script standard che eseguono un po' di test in parallelo per accelerare».
- **F2:** «cargo test ci metta sempre una vita e mezza, anche su questa macchina»; «mi interessa quella locale che sia veloce».
- **F3:** «nella build l'unica cosa che deve interessare del diario e che la funzione "Diario" funzioni correttamente, non quello che c'e specifico di questo diario».
- **F4:** «queste ottimizzazioni consigliate mi piacciono»; «invece di chiamare 10 volte git per dieci cose diverse si invoca una sola volta».
- **F5:** «ok prepara un plan completo per tutte le ottimizzazioni».
- **F6:** «ok procedi pure»: approvata l'esecuzione del piano NL0…NL8, senza autorizzare commit, push o pubblicazione.
- **F7:** 2026-12-15, sessione corrente: «rendere i tempi di build 10 volte più veloci, anche sul run github quando viene eseguita la build per l'altro sistema operativo, senza togliere nessuna funzionalità all'applicazione». Estende esplicitamente l'ambito al cloud per il nuovo incarico; non autorizza commit, push o pubblicazione.
- **F8:** 2026-12-28, sessione 01a2be68: «voglio che da quando scrivo di fare una build a quando posso scaricare l'aggiornamento in studio passino 5 minuti, 7 al massimo»; «sicuramente fai i punti da 1 a 4 come consigliato» (cloud in parallelo alla build locale, Windows nel cloud con il PC di riserva, cache della stabile su `main`, test macOS della stabile sul Mac); «non voglio regressioni».
- **F9:** 2026-12-28, stessa sessione: «di linux ce ne frega relativamente […] se va la build in cloud bene ma se va in errore o non parte non è un problema, si recupererà al prossimo giro».
- **F10:** 2026-12-31, sessione 01a2ccc2: «non è consistente come tempistica […] sono quei picchi che mi danno poi problemi»; «Sicuramente facciamo questi accorgimenti che... hai consigliato il 4 assolutamente tanto il Mac è sempre acceso quindi la build la può fare sempre lui»; «non bloccare la Nightly per gli avvisi di sicurezza […] le Nightly servono per testare veloce il codice appena fatto».

F4 approva la direzione; F5 richiede il piano; F6 ne approva l'esecuzione. L'approvazione non prova implementazione o verifica e non autorizza a pubblicare.

## Requisiti attivi

| ID | Fonte | Stato | Requisito | Scenario concreto |
|---|---|---|---|---|
| NLC-001 | F1, F2, F5 | attivo; obiettivo approvato | Misurare il flusso locale completo, distinguendo preparazione, controlli frontend, compilazione test Rust, esecuzione test Rust, build frontend, build Rust, packaging e upload. | Un rilascio lento indica fase, durata ed esito; la somma sequenziale non viene confusa con il tempo totale di fasi sovrapposte. |
| NLC-002 | F1, F4, F5 | attivo; direzione approvata | Un preflight locale standard orchestra i controlli e impedisce ripetizioni equivalenti sullo stesso stato; i comandi individuali restano utilizzabili. | L'agente non deve ricostruire a mano check, test, comandi e controlli nativi prima di ogni Nightly. |
| NLC-003 | F3 | attivo; approvato | I test della funzione Diario usano esclusivamente progetti, sessioni e archivi di prova isolati; il diario reale non e un input di accettazione della build. | Lo scenario sources passa con sessioni sintetiche di due progetti, filtra quelle estranee e non apre gli archivi personali dell'utente. |
| NLC-004 | F4 | attivo; direzione approvata | Ridurre i processi Git delle fixture: accorpare letture equivalenti, configurare senza un processo per chiave e condividere solo basi immutabili di prova. | Due test partono da copie indipendenti dello stesso seed; modificare una copia non modifica l'altra; diminuiscono i processi di preparazione. |
| NLC-005 | F1, F2, F4 | attivo; direzione approvata | Parallelismo limitato e misurato, rispettando file generati, singleton e lock Cargo. | Le traduzioni sono preparate una volta; i test JS isolati per processo e il ramo Rust non corrompono risorse condivise; nessun comando Cargo contende la stessa target directory con un altro comando Cargo. |
| NLC-006 | F4, F5; proposta tecnica derivata | attivo; progettato, non implementato | Riutilizzare esiti Rust riusciti solo quando tutti gli input rilevanti sono identici e la prova e completa; input sconosciuti o prova invalida obbligano al controllo completo. | Una modifica solo frontend puo riusare la verifica nativa; cambiare build.rs, dipendenza, test incluso, toolchain o configurazione la invalida. |
| NLC-007 | F2, F4; vincolo di correttezza | attivo; progettato, non implementato | Conservare gli scenari comportamentali, inclusi Git/worktree reali, ed errori bloccanti; non sostituire operazioni verificate con mock o skip silenziosi. | Un pull fast-forward reale riesce; repository dirty/untracked e conflitti mantengono i rifiuti previsti; un gate fallito impedisce la pubblicazione. |
| NLC-008 | F2, F5; estensione F7 | attivo; perimetro esteso esclusivamente al nuovo incarico cloud del 2026-12-15 | Non modificare build cloud, piattaforme distribuite, configurazione Sophos o comportamento Git di produzione per accelerare i test. Per il nuovo incarico cloud e' ammessa l'ottimizzazione del run GitHub per l'altro sistema operativo, senza cambiare piattaforme distribuite, build stabile, Sophos o comportamento Git di produzione. | Il flusso continua a distribuire le stesse piattaforme; i repository di lavoro e le impostazioni globali Git non vengono alterati dalle fixture. |
| NLC-009 | F4, F5; vincolo operativo | attivo; progettato, non implementato | Preservare lavoro parcheggiato, versioni stabili, autorizzazione esplicita a pubblicare e identita del commit/installer. | Preparazione locale senza commit; dry-run non carica asset; un errore ripristina le versioni; modifica durante i controlli invalida la prova. |
| NLC-010 | F1, F2, F5 | attivo; direzione approvata | Scegliere le ottimizzazioni con confronti locali omogenei, senza promettere durate non misurate. | Report prima/dopo sullo stesso scenario e toolchain, con cache fredda/calda distinte, numero di processi e risultati funzionali. |
| NLC-011 | F7 | attivo; obiettivo 10× non verificato | Obiettivo di riduzione dei tempi di build 10× a parita' di scenario, anche sul run GitHub per l'altro sistema operativo, senza togliere funzionalita'. | Confronto omogeneo sul medesimo scenario; baseline run GitHub 49541272414: 31m42s, fasi macOS Cargo 619+584s e Windows test 454s. Nessuna verifica futura dichiarata come eseguita. |
| NLC-012 | F8 | attivo; implementato, tempo **non verificato** | Dalla richiesta alla comparsa in Studio passano 5 minuti, 7 al massimo. Dal Mac il cloud parte insieme alla build locale; si pubblica solo con i gate verdi e Studio controlla subito gli aggiornamenti. | Chiedo una Nightly dal Mac: entro 7 minuti la barra di Studio propone la versione nuova e la release contiene anche l'installer Windows dello stesso commit. |
| NLC-013 | F9 | attivo; implementato, non verificato su una pubblicazione | Linux non trattiene mai le altre piattaforme: ha un run separato, che nessuno attende. Un suo errore si recupera alla Nightly successiva. | Il run Linux fallisce: DMG e installer Windows escono lo stesso e lo script termina con successo. |
| NLC-014 | F10 | attivo; implementato, non verificato su un push | Ogni push su `main` esegue da solo tipi, test JS, relay, test Rust su Linux e lint Rust su Windows (`controlli-main.yml`). Restano alla Nightly i test Rust su Windows. | Parcheggio un lavoro con «commit e push»: se rompe un test lo si vede subito su GitHub, non quando chiedo la build. |
| NLC-015 | F10 | attivo; implementato e verificato in locale | I controlli rapidi (`verify:nightly -- --quick`) comprendono le voci del changelog e il bundle di Studio Design. | Una voce con un'area inesistente ferma il comando in pochi secondi, prima del commit. |
| NLC-016 | F10 | attivo; implementato, lettura verificata su run reali | Un commit già bocciato per un errore nel codice non si rilancia: contano solo i passi del codice e l'esito più recente di ogni job. `--ignore-red` lo ripete per un test instabile. | Rilancio la Nightly sullo stesso commit rosso: si ferma subito con il passo fallito e il link. Un errore di rete o un runner mancante non blocca. |
| NLC-017 | F10 | attivo; implementato, **non verificato fra i due computer** | Il DMG lo compila il Mac. Dal PC l'intera Nightly passa al Mac collegato, che usa il percorso di NLC-012; `nightly.yml` di base compila solo Windows e Linux. Senza Mac il PC pubblica Windows e il cloud tenta macOS e Linux in run separati. | Chiedo una Nightly dal PC con il Mac acceso: il log del Mac scorre sul PC e nessun runner macOS viene usato. |
| NLC-018 | F10 | attivo; implementato, non verificato su un run | Gli avvisi di sicurezza sulle dipendenze si segnalano nella Nightly e nei controlli su `main`, ma bloccano soltanto la stabile. | Esce un avviso su una dipendenza: la Nightly esce lo stesso, la stabile si ferma. |

NLC-017 aggiorna R-MI-37 per la Nightly lanciata dal PC: prima il PC compilava Windows e il Mac solo il DMG.

NLC-012 precisa tre requisiti senza rimuoverli. NLC-002: dal Mac tipi, test JS e relay li controlla il gate cloud dello stesso commit, non più anche il preflight; la suite JS su macOS gira nella release stabile. NLC-005: Cargo resta occupato da un comando alla volta, gli harness già compilati girano insieme alla build. NLC-008: l'ambito cloud comprende ora anche la stabile. Per R-MI-37 il PC resta la riserva (`--remote`, o GitHub che rifiuta il run). Una Nightly lanciata dal PC segue il percorso in serie, non coperto dall'obiettivo, solo se il Mac non è disponibile (NLC-017).

Nessun requisito esistente viene rimosso o sostituito. Il piano operativo e in `../PLAN.md`, sezione «Nightly locale Windows — accelerazione delle verifiche e del rilascio».

## Evidenze raccolte, non accettazione dell'implementazione

| Data | Scenario | Risultato osservato | Prova |
|---|---|---|---|
| 2026-11-05 | `npm test`, sequenziale | 73,0 s; 1384 passati, 1 fallito, 1 saltato. Lo scenario sources del diario richiede 55,1 s. | Output nella sessione corrente; runner `scripts/run-smoke-tests.mjs`. |
| 2026-11-05 | Stesso scenario sources con cartella agente temporanea | 135 ms; documenti trovati e nessuna `.omp` creata. Non e una modifica permanente della suite. | Probe temporaneo in memoria, rimosse le directory create, sessione corrente. |
| 2026-11-05 | `npm run check`; `npm run check:commands` | 89,7 s, 0 errori e 6 warning; 4,4 s, catalogo allineato. | Output nella sessione corrente. |
| 2026-11-05 | `cargo test --manifest-path src-tauri/Cargo.toml --lib --no-run` | 55,4 s complessivi, 54,92 s Cargo; successo, 16 warning; nessun test eseguito. | Output nella sessione corrente. Non rappresenta il tempo dell'intera suite. |
| 2026-11-05 | Help del test harness Rust | I test sono paralleli per default; `RUST_TEST_THREADS` non impostata nell'ambiente osservato. | Eseguibile lib-test esistente, opzioni `--list` e `--help`, sessione corrente. |
| 2026-11-03 | Sei scenari Git/worktree dopo ottimizzazione fixture | 284 s complessivi, 221 processi Git, nessuna manutenzione automatica; pull a seed pronto 22,3 s. | `../diario/2026-11.md`, sessione 01a1a066. Misura storica, non rieseguita qui. |
| 2026-12-15 | Run GitHub `49541272414` (baseline cloud per l'altro OS) | 31m42s complessivi; fasi macOS Cargo 619+584s, Windows test 454s. | Baseline riferita dall'utente in sessione; non rieseguita qui e non dichiarata come verifica dell'ottimizzazione. |
| 2026-12-28 | Nightly reali del giorno, dal push al run cloud e dal run alla fine | Solo Mac: 8–10 min + 8–10 min. Con il PC: 18 min + 6–7 min. Prima del push l'agente eseguiva lo stesso preflight, 325–580 s. | Run `52240563003`, `52256233033`, `52273611226`, `52332016136`; log di sessione. |
| 2026-12-28 | Passi locali isolati su Mac M1, una modifica Rust | Compilazione test 131–166 s, con sole tabelle di riga 72 s; clippy 33–61 s; harness 50 s da soli e 64 s insieme alla build; build del DMG 91 s insieme agli harness. | Sessione 01a2be68. |
| 2026-12-28 | `npm run nightly -- --dry-run` sul percorso nuovo | Riuscito, file di versione ripristinati, nessun upload. 914,7 s perché senza cloud esegue in locale anche tipi, test JS e relay; carico della macchina fino a 82. Non è una misura di NLC-012. | Sessione 01a2be68. |
| 2026-12-28 | Preflight Rust ripetuto senza modifiche | 301,6 s: test, clippy e doctest ricompilavano ogni volta. Causa presunta `CARGO_MANIFEST_DIR` impostata solo in alcuni comandi; corretta, **effetto non misurato**. | Sessione 01a2be68. |
| 2026-12-28 | Run cloud di prova a cache fredda, senza pubblicare | Verde: gate 5,0 min, relay 2,4, build Windows 18,4, test Windows 11,0 e 7,9. Con la vecchia divisione i test Git duravano 262 s e il resto 14: divisione corretta dopo il run. | Run `52390491733`. |
| 2026-12-28 | Release in «Solo build» a cache fredda | Verde: Windows 23,1 min, Linux 12,0. La cache ora è riusabile dallo stesso ramo; tempo a caldo non misurato. | Run `52390496664`. |

Fallimento noto da correggere prima del confronto verde: `test/studio-docs.test.ts:272`, confronto percorso Windows lungo/alias 8.3. Non eliminarlo ne trasformarlo in uno skip.

## Implementazione e verifica dei requisiti

Tutti NLC-001…010: implementazione **non eseguita**; accettazione end-to-end **non eseguita**. Aggiornare questa sezione con data, scenario, esito e riferimento alla prova dopo l'esecuzione delle fasi del piano; non dedurre la verifica da una spunta.
