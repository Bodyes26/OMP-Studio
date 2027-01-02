# Aggiornamenti e Novità — requisiti

Una sola finestra per aggiornare Studio e omp, qui e sui computer collegati, e un solo
posto per leggere che cosa cambia. Nasce dai task S15 e S16 della coda.

**Fonte:** questionari del 2026-12-23 e prototipo `proto/aggiornamenti-novita.html`
(locale, non versionato), approvato lo stesso giorno. Approvazione, implementazione e
verifica sono tenute separate: una riga «implementato» non dice che lo scenario è stato
provato nell'app installata.

## Requisiti

| ID | Stato | Requisito | Scenario |
|---|---|---|---|
| AGG-001 | Attivo, approvato il 2026-12-23 | Una finestra sola nella scena del π di pietra: versione installata piccola, versione nuova scolpita, tre novità, canale e un'azione. Studio comanda il numero; omp lo prende quando è l'unico a cambiare, e allora il canale non si vede. | C'è solo un nuovo omp: il numero grande è 19.8.11 e il pulsante dice «Aggiorna omp». |
| AGG-002 | Attivo, approvato il 2026-12-23; precisato da AGG-010 | Nella barra in basso un solo pulsante con entrambe le versioni e un avviso alla volta. Dopo il riavvio dice «N novità»: nessuna finestra si apre da sola. | Dopo un aggiornamento la chat resta com'è e in basso compare «7 novità». |
| AGG-003 | Attivo, approvato il 2026-12-23 | Prima di aggiornare si leggono le novità della versione disponibile, confrontata con quella installata. Senza rete la finestra funziona, senza elenco. | Fra 1.12.0.4 e 1.12.0.5 compaiono solo le voci aggiunte. |
| AGG-004 | Attivo, approvato il 2026-12-23 | «Novità» raccoglie Studio e omp con filtri per area e ricerca; «Mostrami» apre l'impostazione descritta, solo per funzioni già installate. | Cerco «github» e «Mostrami» apre Impostazioni › GitHub. |
| AGG-005 | Attivo, approvato il 2026-12-23 | Ogni voce del changelog dichiara un'area e un titolo, uguali nelle due lingue; il rilascio rifiuta le altre. Le immagini accompagnano solo le versioni stabili: l'agente le propone, l'utente le approva, una voce senza immagine è valida. | Una voce senza area blocca `npm run release`. |
| AGG-006 | Attivo, approvato il 2026-12-23 | Lo scarico parte solo a mano. Con lavoro in corso Studio dice che cosa aspetta e offre «Riavvia subito» o «Avvisami quando finiscono»; a lavoro finito chiede il riavvio, non lo fa da solo. | Due agenti lavorano: finiscono, arriva la notifica, il riavvio resta un clic. |
| AGG-007 | Attivo, approvato il 2026-12-23 | «Aggiorna tutto» porta Studio e omp alle versioni nuove qui e sui computer collegati, con un solo riavvio per computer. Dalla riga di un computer si può aggiornare una voce sola. I computer collegati si riavviano da soli quando sono liberi. | PC indietro di Studio e omp: scarica entrambi e si riavvia una volta. |
| AGG-008 | Attivo, approvato il 2026-12-23 | Con un solo computer non c'è la tabella: omp è una riga sotto il numero, se cambia. La percentuale è quella reale dello scarico di Studio; `omp update` non dichiara avanzamento e non si annulla, quindi un'onda sale sulla pietra. Colori dal tema, movimento ridotto rispettato. | Aggiorno solo omp: nessuna percentuale e nessun «Annulla». |
| AGG-009 | Sostituito da AGG-011 il 2026-12-28 | Le Nightly si numerano 1.12.0.1, 1.12.0.2…: la base è la prossima versione con funzioni nuove e il numero riparte da 1 quando esce la stabile. Nei file resta `1.12.0-nightly.5`. | Dopo la 1.12.0 la prima Nightly è 1.13.0.1. |
| AGG-010 | Attivo, chiesto il 2026-12-28: «se clicco sulle versioni dovrebbe aprirmi la finestra delle versioni ed eventuali aggiornamenti»; «Se clicco proprio su "3 novità" allora ci sta» | Le versioni nella barra aprono sempre la finestra degli aggiornamenti. «N novità» è un pulsante distinto che apre Novità. | Con 3 novità non lette clicco sulla versione: si apre la finestra degli aggiornamenti, con il collegamento alle novità. |
| AGG-011 | Attivo, chiesto il 2026-12-28: «avrebbe più senso la nightly fosse 2.0.0.1, .2; e quando si fa release diventa 2.1.0 o 2.0.1 in base alla mia decisione sul momento» | Le Nightly si leggono `ultima stabile.N` e ripartono da 1 a ogni stabile. Nei file resta la patch successiva, `2.0.1-nightly.5` per 2.0.0.5: semver mette una prerelease prima della sua base. | Dopo la 2.0.1 la prima Nightly è 2.0.1.1; la stabile seguente può essere 2.0.2 o 2.1.0 e in entrambi i casi risulta più nuova. |
| AGG-012 | Attivo, chiesto il 2026-12-28: «non c'è un modo per aggiornare e controllare se ci sono nuovi aggiornamenti se c'è già uno in attesa riconosciuto, studio o omp che sia» | «Controlla» resta disponibile con un aggiornamento in attesa o già scaricato. Una versione più nuova di quella scaricata qui la sostituisce; un pacchetto chiesto da un altro computer non si tocca. | 2.0.0.4 in attesa, esce la 2.0.0.5: Controlla propone la 2.0.0.5. |
| AGG-013 | Attivo, chiesto il 2026-12-28: «non ha la barra progresso il download di studio su un'altra macchina» | La riga di un altro computer mostra la percentuale reale dello scarico di Studio. Un computer con una versione precedente mostra solo «scarica». | Aggiorno il PC dal Mac: la barra del PC avanza. |
| AGG-014 | Attivo, chiesto il 2026-12-28: «ci sta che si possa già scrivere ma togli il ring focus» | All'apertura delle novità il fuoco è nella ricerca, segnalato da una sottolineatura. | Apro le novità e scrivo subito, senza anello intorno al campo. |
| AGG-015 | Attivo, chiesto il 2026-12-31: «da una nightly il pc windows ha forzato il mac a tornare indietro invece di controllare se c'era l'aggiornamento per lui prima e fare quello, non ha senso non deve capitare»; precisa AGG-007 e R-MI-38 | Aprendo la finestra Studio controlla prima la macchina in uso; fino all'esito non c'è nulla da premere. Una macchina non viene mai portata a una versione inferiore, nemmeno su richiesta di un'altra: lo rifiuta anche chi riceve. | PC con la 2.0.2, Mac con la 2.0.2.3: il PC trova la 2.0.2.3 e aggiorna solo sé stesso. |
| AGG-016 | Attivo, segnalato il 2026-12-31: «github dà errore 403 forbidden ad aggiornare il pc windows a 2.0.2.4» | Controllo e scarico di Studio usano l'accesso GitHub già configurato (token o `gh`), con quota propria invece delle 60 richieste l'ora condivise dalla rete. Un accesso non valido non blocca: si riprova senza. A quota finita il messaggio dice a che ora riprovare. | Rete con quota anonima esaurita e GitHub collegato: il PC trova e scarica la Nightly. |

## Cutover

Le rimozioni sono state chieste e confermate una per una il 2026-12-23.

| Prima | Esito | Dove |
|---|---|---|
| IMP-004, computer collegati nella schermata di aggiornamento | Mantenuto | Righe della finestra unica (AGG-007) |
| R-MI-38, aggiornare l'altro computer | Mantenuto | Voce nella riga del computer; «Aggiorna Studio su M» apre la finestra |
| R-MI-38, conferme «Aggiorna Studio su PC» e «Aggiorna entrambe» | Rimosso, confermato | Il clic nella finestra è già la scelta |
| R-MI-64, aggiornamento automatico dei computer più vecchi | Mantenuto | Invariato |
| R-MI-67, lettura della versione di omp altrove | Mantenuto | Invariato |
| R-MI-68, domanda automatica «Aggiornare omp su PC?» | Rimosso, confermato | Riga del computer indietro nella finestra |
| R-MI-69, R-MI-70, `omp update` remoto e riavvio completo | Mantenuto | Invariato; con Studio nello stesso giro il riavvio è uno (AGG-007) |
| Finestra di aggiornamento di omp e domanda «Riavvia» successiva | Rimosso, confermato | Finestra unica (AGG-001, AGG-006) |
| Finestra delle novità di omp | Rimosso, confermato | Scheda «omp» di Novità; `/changelog full` mostra tutta la storia |
| Pulsanti separati Studio e OMP nella barra | Rimosso, confermato | Pulsante unico (AGG-002) |
| Collegamento alla release su GitHub | Mantenuto, richiesto il 2026-12-23 | Piede della finestra, accanto al canale |
| Nome del file e checksum nella finestra | Rimosso, confermato il 2026-12-23 («si possono escludere») | La verifica del checksum prima di installare resta |

## Implementazione e verifica

| ID | Implementazione | Verifica |
|---|---|---|
| AGG-001, 008 | `src/lib/components/updates/` (`UpdateWindow`, `UpdateView`, `stoneScene.ts`), `updateCenter.svelte.ts`, `ompUpdater.svelte.ts` | 2026-12-23: finestra reale nel browser con dati simulati, disponibile, in corso, in attesa, solo omp, un computer o due, temi chiaro e scuro. Installazione vera da provare |
| AGG-002 | `UpdateStatusButton.svelte` | 2026-12-23: avvisi nel browser. Primo riavvio dopo un aggiornamento da provare |
| AGG-003 | `src/lib/updates/changelog.ts`, `updateNews.svelte.ts`, comando `fetch_update_changelog` | 2026-12-23: `test/update-news.test.ts`, test Rust `changelog_url_accepts_only_commits_and_version_tags`. Confronto con una Nightly pubblicata da provare |
| AGG-004 | `NewsView.svelte` | 2026-12-23: filtri e ricerca nel browser. «Mostrami» da provare nell'app |
| AGG-005 | `CHANGELOG_AREAS` e `changelogAreaErrors` in `scripts/release.mjs` | 2026-12-23: `test/release-changelog.test.ts`; il controllo sulle voci del repository è in `test/update-news.test.ts` |
| AGG-006 | `updateCenter.svelte.ts`, `notifyUpdateReady` | Attesa e notifica da provare nell'app installata |
| AGG-007 | `withOmp` in `studio_update_remote_start` e `installWhenIdle` | 2026-12-23: `test/peer-update.test.ts`, richiesta unica osservata nel browser. Due computer da provare; un computer con una versione precedente ignora `withOmp` e aggiorna solo Studio |
| AGG-009 | `scripts/nightly-version.mjs`, `formatVersion` | 2026-12-23: `test/studio-updater.test.ts`. Prima Nightly numerata da pubblicare |
| AGG-010 | `UpdateStatusButton.svelte` | Clic nell'app installata da provare |
| AGG-011 | `scripts/nightly-version.mjs`, `formatVersion`, `compareStudioVersions`, `ordered_version` in `studio_updater.rs` | 2026-12-28: `test/studio-updater.test.ts`, `test/peer-update.test.ts`, test Rust `le_nightly_del_vecchio_schema_precedono_quelle_nuove`. Passaggio 2.1.0.2 → 2.1.0.3 → 2.0.0.4 su un'installazione vera da provare |
| AGG-012, 014 | `updateCenter.svelte.ts`, `UpdateView.svelte`, `NewsView.svelte` | 2026-12-28: app nel browser con IPC simulato, da 2.0.0.4 a 2.0.0.5, esito «Niente di più recente», fuoco senza anello. Sostituzione di un pacchetto già scaricato da provare |
| AGG-013 | `progress` in `RemoteUpdateStatus`, `note_remote_progress` | 2026-12-28: test Rust `lo_stato_remoto_riporta_l_avanzamento_del_proprio_scarico`, barra nel browser con dati simulati. Due computer veri da provare |
| AGG-015 | `needsManualUpdate`, `phase` e `show` in `updateCenter.svelte.ts`, `is_update` in `studio_updater.rs` | 2026-12-31: `test/update-center.test.ts`, `test/peer-update.test.ts`, test Rust `una_versione_inferiore_non_e_mai_un_aggiornamento`. Due computer veri da provare |
| AGG-016 | `GithubClient` in `studio_updater.rs`, `api_credential` in `github/auth.rs` | 2026-12-31: dal Mac con quota anonima esaurita e accesso `gh`, controllo Nightly riuscito e installer Windows raggiungibile (200); senza accesso o con token errato, messaggio con l'ora. Test Rust `solo_la_quota_esaurita_dice_quando_riprovare`, `il_token_va_solo_all_api_di_github`. PC Windows da provare |

**Passaggio da 2.1.0.x (AGG-011).** Le 2.1.0.1 e 2.1.0.2 già installate propongono solo ciò
che semver dice più nuovo, quindi non vedrebbero la 2.0.0.x. La prossima Nightly resta
2.1.0.3 e porta il nuovo ordine, in cui ogni `X.Y.0-nightly.N` precede `X.(Y-1).1-nightly.N`;
dalla successiva si passa a 2.0.0.4. Il numero non riparte, così lo decide il solo build-id su
ogni macchina. Chi salta la 2.1.0.3 resta fermo fino alla 2.1.0 stabile o a
un'installazione manuale; un altro computer collegato può comunque aggiornarlo.

**Primo passaggio.** La base passa da 1.11.1 a 1.12.0: finché un computer collegato ha la
Nightly vecchia, fra i due restano solo i comandi di aggiornamento (R-MI-10).

**Cambiamento del 2027-01-02 (Impostazioni):** versioni, avanzamento, canale e controllo automatico si vedono nella pagina Aggiornamenti, con la stessa vista della finestra; la finestra della barra resta.
