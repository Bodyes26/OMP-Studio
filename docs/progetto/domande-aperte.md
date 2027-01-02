# Domande aperte

_Cio' che non e' deciso o non si e' trovato._

- I Gate da R2 a R8 non compaiono in `docs/DECISIONS.md` (si passa da R1 a R9): sono stati scartati, assorbiti altrove o mai scritti? [commit b997871]
- Il tag `v0.3.0` punta a un commit del 2026-07-30 rimasto fuori dallo storico pubblico, che riparte da `primo commit` il 2026-07-31: va tenuto, spostato o rimosso? [commit b997871]
- Perché l'interfaccia è diventata bilingue italiano/inglese: chi è il pubblico inglese previsto? Il commit c'è, il motivo non è scritto [commit 7333f06].
- Le decisioni prese dal 2026-10-07 in poi si ricostruiscono solo da commit e documenti: in `history.db` di questa macchina gli ultimi prompt del progetto sono del 2026-10-06 e non ci sono transcript di sessione per questa cartella (lavoro fatto dal Mac o da altre cartelle?).
- PRODUCT.md elenca la «dashboard di analytics» fra i non-obiettivi, ma il Gate R46 la rivede con le Statistiche: il non-obiettivo va aggiornato? [commit 7ffc4a7]
- Gate R35 (coda al reset della quota) e Gate R42 (Indica e disegna) risultano «da verificare» su Windows/macOS/Linux con omp reale: la verifica è stata fatta? [commit 4278971]
- Gate R47 (brief del Laboratorio): gli scenari completi del registro `docs/requisiti/laboratorio.md` restano da eseguire prima di dichiararlo superato [commit 7ffc4a7].

Automazioni e quote — proposta non ancora approvata: sostituire il contatore ambiguo dei processi con stati espliciti; distinguere lavori AI da manutenzione senza consumo AI; separare la riserva breve da quella settimanale e considerare più abbonamenti senza usare il minimo globale attuale. Da definire l’aggregazione delle capacità (percentuali non sommabili senza denominatore) e da verificare l’instradamento di omp verso un account effettivamente utilizzabile: oggi Studio passa il modello, non seleziona la credenziale nel lancio dei titoli. [sessione corrente]

Aggiornamento Automazioni (2026-10-29): le precedenti domande su pannello/quote e l’estensione a regole personali sono state affrontate nell’intervista. Registro canonico: docs/requisiti/automazioni.md, AUT-000/AUT-000A e AUT-001–106; 27 scenari di accettazione ancora non eseguiti. Scelte singole approvate, incluso motore Rust/SQLite, interfacciaA, icona terminale+orologio, Crea con AI e tray/menu bar. Resta soltanto la conferma finale della specifica complessiva; nessuna autorizzazione al codice o rilascio. Le prove finora sono diagnostica quota e prototipi browser, non prova della nuova funzione o delle integrazioni native. [sessione corrente]

Chiusura progettazione Automazioni (2026-10-29): conferma finale acquisita con «Confermo la specifica, senza implementare». Fa fede docs/requisiti/automazioni.md, stato approvato. Le precedenti proposte e domande della stessa sessione sono risolte dal registro; restano future attività di implementazione e verifica, non autorizzate ora. Qualsiasi nuovo vincolo che cambi comportamento/costi/permessi/perimetro richiede nuova decisione esplicita. [sessione corrente]

- Override degli agenti e modello per subagente (2026-11-01): `task.agentModelOverrides` dell'utente (task: @task, scout/sonic: @smol, reviewer/security-reviewer: @slow) coincide con i modelli predefiniti degli agenti di omp ma blocca il modello scelto in chat. Toglierli, tenerli o lasciarlo fare alla scheda? [sessione 01a19634]

Studio Remote mobile — da scegliere insieme dopo il rapporto comparativo: accesso centrato su conversazioni, richieste di attenzione o spazio di lavoro per progetto. Sono alternative da provare, non decisioni approvate; anche la piattaforma PWA/nativa resta valutabile. Prima del codice ufficiale, validare anteprime con conversazioni lunghe, domande dell’agente, cambio progetto/corsia, artefatti e perdita/ripresa della connessione. Fonte: richiesta utente della sessione corrente. [sessione 01a1973a]

Studio Remote mobile — aggiornamento del 2026-11-01, a seguito delle risposte esplicite dell’utente nella sessione corrente: risolta la scelta dell’unità di navigazione, che è il progetto, presente una sola volta nell’elenco dei progetti aperti della macchina selezionata. Ordine richieste → al lavoro → fermi; sessioni storiche solo nel menu interno; rami selezionati esplicitamente, salvo apertura diretta dell’unica richiesta con ramo chiaramente identificato. Non sono più alternative aperte le home centrate su singole conversazioni o singoli lavori. Confermati controllo/completamento e avvio urgente, verifica tramite sole anteprime e Git comandato all’agente in chat. Direzione visiva approvata: identità Studio, più ariosa e touch. Restano da validare mediante anteprime composizione, spazi, soglie di affiancamento e usabilità dei flussi; non è ancora approvato un layout finale né è stata decisa una migrazione dalla PWA. [sessione 01a1973a]

Controllo modelli e login (2026-11-04): correggere l’allarme sul namespace web (web/tavily usa la credenziale tavily, non web; il catalogo chat e models.db non rappresentano le sorgenti di ricerca). Riprodotte 28 segnalazioni sulle assegnazioni locali, di cui 20 web: non sono 28 modelli unici né 28 assegnazioni perdute. Separare inoltre provider configurato da login valido: Command Code è mostrato configurato quando disabled_cause è nullo e il catalogo continua a elencare modelli, anche nel caso di accesso perso segnalato dall’utente. Diagnosi soltanto: correzione e scenari end-to-end ancora da implementare/verificare; nessuna credenziale o assegnazione cambiata. [sessione corrente]

Aggiornamento 2026-11-04 — la correzione del controllo Tavily/Command Code descritta sopra è implementata e ha superato il gate finale. Registro canonico: docs/requisiti/salute-modelli.md (SAL-001…006). Smoke del comando nativo con dati reali: Tavily riconosciuto senza falsi allarmi, Command Code segnato reauth_required, assegnazioni preservate. La resa visiva Provider è verificata separatamente con fixture isolate, senza seconda istanza desktop. Restano soltanto la pubblicazione Nightly e la verifica del rinnovo login sull'account reale dell'utente; nessuna richiesta AI a pagamento per il controllo. [sessione corrente]

Tavily/Command Code — pubblicazione chiusa il 2026-11-04: Nightly 1.9.1-nightly.1793803047176 pubblicata e verificata su Windows (installer e nightly.json, commit 201a040). Non resta da pubblicare la correzione; resta non eseguito soltanto il rinnovo del login reale dell'utente, non necessario alla prova della rilevazione del login perso. Le build macOS/Linux sono state avviate dallo script Nightly e non sono incluse nella verifica Windows qui registrata. [sessione corrente]

2026-11-05 — Accelerazione Nightly proposta, non ancora approvata o implementata: correggere l'isolamento dei test del diario (55,1 s nello scenario sources contro 135 ms con cartella agente temporanea), raccogliere tipi/test/catalogo in un preflight standard con prerequisiti i18n e concorrenza limitata, evitare cargo check immediatamente prima di cargo test a parità di target/feature quando ridondante, aggiungere cache Cargo CI. Non ridurre copertura o piattaforme implicitamente; eventuali job Rust separati possono compilare in parallelo al packaging ma devono restare bloccanti per la pubblicazione. Resta da risolvere il confronto lungo/8.3 in test/studio-docs.test.ts:272 e da misurare il guadagno end-to-end prima di promettere tempi di rilascio. [sessione 01a1aafb]

Precisazione dell'utente 2026-11-05: la priorità dell'indagine Nightly è il tempo locale Windows, non le build cloud degli altri OS; le proposte cloud precedenti non sono una priorità approvata. Il diario reale e le sessioni personali devono restare separati dalle fixture che verificano la funzione Diario. Per Rust distinguere il costo di preparazione dell'eseguibile dei test (55,4 s misurati oggi) dall'esecuzione degli scenari Git; il runner è già parallelo. Proposta ancora da implementare e verificare: un preflight locale unico con tempi separati, controlli frontend e backend indipendenti sovrapposti con limiti, nessuna ripetizione di check/test equivalenti e riuso di verifiche native riuscite solo a parità documentata di input, dipendenze, configurazione e toolchain. Nessuna esclusione silenziosa dei test Git dal gate. [sessione 01a1aafb]

2026-11-05 — Piano operativo completo richiesto dall'utente ora registrato: docs/PLAN.md, sezione Nightly locale Windows, fasi NL0…NL8; requisiti e stato di approvazione/implementazione/verifica in docs/requisiti/nightly-locale.md (NLC-001…010). Le note esplorative precedenti confluiscono in questo piano; le ottimizzazioni cloud restano fuori scope. Implementazione non avviata. Restano da dimostrare input completi per il riuso Rust, guadagni locali e assenza di regressioni degli scenari Git; nessun risparmio stimato e trattato come misura. [sessione 01a1aafb]

- Automazioni AUT-014: va provato lo scenario reale, una chat che finisce con un'automazione a calendario attiva non deve farla partire (corretto il 2026-11-05, coperto solo da test unitario).
- Pulizia dei 16 warning Rust di codice inutilizzato in automazioni e desktop_presence: decidere se rimuovere o collegare (es. branch_matches, write_readonly_session_config). [commit 645a5c0]

- Risolta il 2026-11-05: i warning Rust di codice inutilizzato sono stati eliminati con la pulizia clippy della 1.10.0.
- Da decidere: aggiungere clippy -D warnings a verify:nightly, così che il lint della release non fallisca solo in CI.
- Da ricontrollare: togliere --ignore=GHSA-gcqx-w48m-w2h4 da gate.yml quando deepmerge o @sveltejs/vite-plugin-svelte pubblicano una correzione. [commit 23d36be]

2026-11-09 — Compatibilità OMP 18.18.3: da correggere riepilogo ask (askResult.ts ignora details.answers[]) e anteprima (askStream.ts legge solo questions[]), difetti riprodotti importando i parser reali con il nuovo payload. Il runtime RPC conserva il flusso campo per campo select/input/editor; un modulo intero richiede un contratto host/runtime perché ui.formDialog non è implementato dal contesto RPC upstream. Da riallineare inoltre soglia setup Studio 2 rispetto a upstream 3; non implica abilitare auto-update. Indagine soltanto, nessuna implementazione o pubblicazione approvata; prova GUI non eseguita. Rapporto locale: ricerca/omp-18.18.3-impatto-studio-2026-11-09.md. Fonti upstream: release v18.18.3, packages/coding-agent/src/tools/ask.ts, packages/coding-agent/src/modes/rpc/rpc-mode.ts e packages/tui/src/setup/setup-version.ts al tag v18.18.3. [sessione 01a1c00e]

2026-11-09 — Ask HTML, aggiornamento dopo l'intervista: l'utente sceglie modulo unico e rifiuta esplicitamente qualsiasi invio automatico; segnala che oggi non riesce a rispondere al tool, quindi il fallback seriale non può essere considerato accettazione del caso d'uso. Requisiti in docs/requisiti/ask.md e bozza ASKP00…07 in docs/PLAN.md. Da confermare perimetro e dettagli UX; da provare in implementazione il loader/override sul binario stock per l'adattatore locale del modulo completo. I wildcard export non costituiscono un blocco dimostrato. Se quella strada non soddisfa il contratto, occorre dipendenza upstream esplicita, non una consegna ridotta. Nessuna autorizzazione al codice o al rilascio; nessuna rimozione oltre all'auto-invio confermata. [sessione 01a1c00e]

2026-11-09 — Ask, allegati alla risposta: chiarita la causa della coda osservata dall'utente (risposta UI seguita da steer immagini). Il contratto upstream consente testo+immagine nello stesso tool result, ma ask stock restituisce soltanto testo: il nuovo adattatore deve produrre il risultato multimodale prima della continuazione dell'agente. ASK-013 e ASKP00/04 richiedono prova reale di immagine nello stesso risultato ask, zero messaggi separati e nessun invio del solo testo in caso di errore allegato. ASK-014 registra la conferma del comando per sezione. Restano non implementati e da verificare il collegamento al runtime stock e la consegna end-to-end; nessuna pubblicazione autorizzata. [sessione 01a1c00e]

2026-11-09 — Ask HTML: le proposte del piano sono approvate per l'implementazione completa (F8); codice scritto per ASK-001…014, incluse note/immagini nello stesso risultato, modulo condiviso, ack owner, storico/anteprima e setup 3. Non e' piu' una proposta da implementare. Restano intenzionalmente non eseguite tutte le prove sul nuovo percorso: l'utente ha chiesto «non fare test [...] scrivi solo il codice» prima della build. Il registro mantiene separati codice e verifica; nessun esito verde o funzionamento desktop dichiarato. Nessun commit, bump o pubblicazione autorizzato. [sessione 01a1c00e]

2026-11-09 — Chiusa la verifica rimasta aperta su ask, file esterni, colonne e Studio Remote. L'utente, dopo aver provato l'app, ha detto «ho provato tutto funziona» e ha chiesto la Nightly. I registri in docs/requisiti/ riportano quella prova. Non chiude le domande più vecchie (tag v0.3.0, Gate storici, automazioni, clippy, prewalk, subagenti): non erano parte di questa prova. [sessione corrente]

- Provisioning omp su nuove installazioni: spostare shellPath da settings.json (legacy) a config.yml via `omp config set`, eseguirlo anche quando omp è già presente? Introdurre una versione minima di omp con avviso in Studio? Sostituire powershell.exe in setup.rs (PATH, font) e pty/mod.rs (argomenti con % o ")? [sessione 01a1c9c4]

2026-11-11 — Risolta la domanda precedente sul provisioning di omp: shellPath va in config.yml quando esiste (settings.json solo su macchina nuova, che omp migra) anche per chi aveva già omp; versione minima 18.18.3 con chip acceso e «Aggiorna omp» nel setup; avviso Git Bash mancante; nessun powershell.exe in setup.rs e pty/mod.rs. Resta da provare sul percorso reale una macchina senza omp e una con omp preesistente senza shellPath. Vedi DECISIONS.md, Gate R11 «Revisione 2026-11-11». [sessione corrente]

2026-11-11 — Browser Studio: la funzione dal vivo (takeover, privata, stream) dipende da un omp con `browser-live-v1` che esiste solo su rami locali di un clone di oh-my-pi senza PR upstream; l'omp.exe 18.18.8 installato non la contiene. DECISIONS.md dà il Gate R23 SUPERATO, BROWSER-STUDIO.md no. Come portarla agli utenti, o ridimensionarla? Task di progetto in coda (fe4a91a1). [sessione 01a1cacb]

2026-11-11 — Collegamento diretto Studio↔Studio senza relay (esplorazione, nessuna decisione): contraddice due vincoli del Gate R44 (nessuna porta in ingresso sulle macchine con Studio; schede di progetto remote L2 e file/editor/Git/shell fuori perimetro). Da decidere: perimetro del «controllo completo» (stesso perimetro del mobile, oppure file/Git/terminale), rete ammessa (solo LAN/VPN, nessun attraversamento NAT senza relay), modello di fiducia (abbinamento con codice e chiave fissata), chi ha l'autorità quando lavorano insieme utente locale e remoto, e se serve anche «sposta il lavoro su questo computer» (omp non sincronizza sessioni: jsonl, blob e percorsi assoluti sono locali). [sessione 01a1cc19]

- Da ricontrollare: togliere --ignore=GHSA-fc5q-39xc-vjpf (picomatch <=4.0.7, ReDoS, solo build) da gate.yml quando picomatch pubblica una versione corretta. [commit d892c2b]

Correzioni per omp 19.2.1 ancora da fare (2026-11-26): studio-ask (import html-form e immagini), check-setup-flow (pacchetto e percorsi del setup), xdev→commands in rpc/mod.rs, xd://report_issue nel Lab, prompt Piano con propose. [sessione 01a20e33]

2026-11-28 — omp 19.2.1 esegue quasi tutti i comandi RPC in una sola fila e accoda le risposte dietro i progressi dei subagenti (rpc-input/rpc-output nel bundle): Studio ora lo tollera, ma una corsia prioritaria per le risposte e un limite di frequenza dei progressi sarebbero correzioni upstream. L'utente ha scelto di non preparare la segnalazione per ora. Da provare sulle due macchine reali: scenari di R-MI-71…74 e le verifiche elencate in docs/PLAN.md (Polish di stabilità). [sessione 01a221c1]

Prima del bump 1.11.0: scenari reali sulle due macchine (pull e fine turno su Windows, merge aperto + pull, task assegnato, ask + reload/remoto, abbinamento LAN a 60 s, revoca telefono). RV-F6 (code per macchina+percorso) rimandata a 1.11.1. [sessione 01a22392]

Prima della stabile 1.11.0 (review statica di 5ddc92bf): correggere rollback Git con stage distinto dal disco, recupero per worktree e merge in corso, passaggio/riapertura chat, consegna task scaduti e ID macchina in coda, confine Lettura Git e revoca delle anteprime, identità degli aggiornamenti remoti durante l’attesa; allineare soglia omp di ask. Restano aperte le prove reali di docs/PLAN.md sulle due macchine e l’upgrade stabile da 1.10.0 con installer Windows e portachiavi macOS (R-MI-66). Nightly documentata sul commit 11bd6ad, non sul candidato 5ddc92bf. [sessione 01a22cc8]

Accesso agenti (R-AGA): come provare nell'app reale coda→corsia→anteprima→snapshot senza avviare una seconda istanza di Studio (AGENTS.md lo vieta)? Opzioni: provarlo dopo l'integrazione nella Nightly, oppure autorizzare un'istanza demo separata (sh.omp.studio.agentdemo). [sessione 01a254bd]

Accesso agenti (2026-12-08, review notturna): una Principale a terminale con input in sospeso manda il lavoro in un worktree invece di dare blocked come chiede R-AGA-24; nessuna build Windows dell'accesso agenti è mai stata osservata (gate cloud fermo su bun audit/DOMPurify); da provare sull'app nuova «Presenta» con copia remota e snapshot PNG reale. [commit d866f30]

Prestazioni ×100 (PERF-002…015): manca il confronto prima/dopo su build installate Mac↔Windows, inclusi peer a versione mista e annunci persi. Misurare i fetch da origin nel budget Git totale senza diradarli, e verificare il limite di R-MI-57 anche quando i repository superano la finestra del battito. Evidenza e procedura: docs/PLAN.md, sezione Prestazioni, e docs/requisiti/prestazioni.md. [sessione 01a25ed7]

Nightly multipiattaforma, run 48535198901 / job Linux 149114175869: an_advance_that_cannot_reapply_the_staged_version_rolls_back ripristina HEAD, indice e contenuti secondo le asserzioni, ma lascia refs/studio/pending-restore. Lo stesso test è verde su Mac e nel precedente run Linux; causa della differenza da isolare prima di pubblicare la matrice. Trigger: Git 2.56.1 su runner Linux. [sessione 01a25ed7]

Quali modifiche grafiche della Nightly 57fcff24 restano? Il resto di 57fcff24 («Uniforma avvio, progetti, chat, palette, coda, file, macchine e impostazioni») non era stato discusso; l'utente le rivede una per una in proto/revisione-grafica-nightly.html. [sessione 01a26ac5]

Prima della 1.11.0 stabile: eseguire le prove reali a due macchine (Mac + Windows) dei R-MI citati nel changelog, oppure dichiararle non provate nelle note di rilascio. Certificato Apple Development da rinnovare entro il 2027-04-18. [sessione 01a26b30]

Multistanza, rischi da riprodurre sulle macchine abbinate: avvio remoto con esito ignoto seguito da auto-avvio locale, sincronizzazione Git con percorsi uguali, coda eventi satura e riavvio host mentre Hermes legge un lavoro prima del caricamento della coda. Non sono risultati di una prova di carico. [sessione 01a26eaf]

Mille — quali idee entreranno nel piano di Studio? Attendere il JSON esportato dal browser con le scelte e le modifiche richieste. Nessuna delle 1.000 proposte è approvata solo perché inclusa nel mazzo. [sessione 01a27b0a]

La selezione da valutare ora è «50 / Solo OMP Studio». Mille rimane consultabile, con voti indipendenti. Criterio per le proposte: beneficio diretto per chi usa Studio o passa da Hermes, nessuna modifica richiesta a omp o Pi, nessuna regia manuale dei subagenti. Non promuovere le proposte a requisiti senza una scelta esplicita. [sessione 01a27b0a]

Ruoli e preset di omp (dalla 19.6.1): con modelPreset impostato i ruoli effettivi delle nuove sessioni vengono dal preset, ma Studio (models_ops.rs, compositore, Ruoli, corsie) legge solo modelRoles. Va gestito modelPreset? [sessione 01a27d86]

Composer (S01–S08): adottare una bozza strutturata con riferimenti stabili agli allegati, condividendo anteprima e conversione con S35/S37? Da concordare durata delle bozze e comportamento dei riferimenti dopo il riordino. [sessione 01a27e12]

Composer, precisazione utente del 16/12: il progetto resta fisso. Come conservare la bozza chat quando dalla coda si modifica un task esistente nello stesso campo? Jev è solo da valutare, non autorizzato a ricevere bozze. [sessione 01a27e12]

Composer CMP-010…011: risolta la distinzione tra primo messaggio e risposta. Alla chiusura del task il primo messaggio va ripristinato nel campo o lasciato tra le bozze? Per la risposta è previsto il ritorno automatico. [sessione 01a27e12]

CMP-012 — Sede delle bozze decisa: sezione della coda task. Resta da scegliere se, chiuso il task, riaprire automaticamente anche il primo messaggio nel composer. [sessione 01a27e12]

Risolta la domanda su CMP-012: il primo messaggio non si riapre da solo (CMP-013/014). Per la scrittura intelligente resta da distinguere il riconoscimento automatico dai suggerimenti da confermare. [sessione 01a27e12]

Composer CMP-017/018: come distinguere il comando naturale iniziale dal contenuto quando HEX inserisce entrambi nello stesso dettato? Oggetti certi e dubbi distinti in CMP-015/016. [sessione 01a27e12]

CMP-019/020: confermati comandi multipli e contenuto da HEX. Quando creare il ramo di un task differito, al salvataggio o alla partenza? [sessione 01a27e12]

CMP-022 risolto: ramo alla partenza. CMP-023: distinguere in locale testo semplice da dettato complesso; decidere cosa fa Invio se la preparazione non è pronta. [sessione 01a27e12]

CMP-025/026: risolta l’attesa con il secondo Invio. Se il riconoscimento cambia l’azione da inviare in chat a salvare un task o programmare, vale ancora il primo Invio? [sessione 01a27e12]

CMP-027 chiarisce il caso task: omp può accodarlo dal messaggio grezzo. Distinguere le scelte che precedono il turno, come il modello del turno corrente. [sessione 01a27e12]

R5, CMP-028: scelta la forma ibrida dei badge. Se cambia l’ordine delle immagini, come mantenere coerenti le citazioni ordinali già scritte? [sessione 01a27e12]

R5.1 risolta: le citazioni seguono la foto e aggiornano gli ordinali. Da decidere il comportamento di Invio con una foto ancora mancante. [sessione 01a27e12]

CMP-030/032: come segnalare un allegato ancora presente dopo la rimozione della sua ultima citazione, senza aggiungere una barra permanente? [sessione 01a27e12]

CMP-033/034: una selezione attiva ma non richiamata resta solo locale? Caso: dieci schede e una selezione residua mentre si risponde «sì, procedi». [sessione 01a27e12]

Risolto CMP-035: anche senza citazione esplicita, della selezione attiva si inviano soltanto file e intervallo di righe. [sessione 01a27e12]

R5.6: formato adattivo concordato (CMP-036/037). Da distinguere il clic che espande la citazione dal comando per tornare alla fonte. [sessione 01a27e12]

CMP-039: distinguere riferimenti nei nuovi incarichi MCP dai seguiti nella stessa conversazione. La V1 non risponde ad Ask né approva conferme. [sessione 01a27e12]

Risposte degli agenti: oltre a file e anteprime, valutare collegamenti diretti al diff di un commit e alle sezioni delle impostazioni, emersi nello storico. [sessione 01a27e12]

R5.10/11 approvati. R6: dove aprire gli strumenti immagine e cosa conservare nelle bozze dopo la censura? [sessione 01a27e12]

R6.1 risolta la collocazione (CMP-045). R6.2: come collegare i punti numerati al testo senza interrompere il dettato? [sessione 01a27e12]

R6.2 / S12 / S62: condividere strumenti e riferimenti delle annotazioni, con passaggio facoltativo dallo screenshot a una tavola Design? Distinguere materiale da inviare e documento modificabile. [sessione 01a27e12]

R6.2: risolta la collocazione con CMP-046. Resta da scegliere come inserire nel testo il richiamo a un segnalino senza interrompere chi ne posiziona diversi. [sessione 01a27e12]

## Chat GUI — confronto con Conversazione III e piano di verifica (17/12/2026)

Piano proposto, non approvazione di nuove funzioni. Fonti: Gate R32 (28/9, docs/DECISIONS.md:1314, non è disponibile il dialogo originale), sessioni 01a1bb0c (8/11, riaggancio), 01a26ac5 (revisione grafica), 01a27e12 (16–17/12, turni 35–49), proto/studio-dialogo-iii.html:285–332 e CMP-001…061. Confronto statico con a7ca2d1a; non una prova visiva della Nightly. I numeri S qui sono le schede votate del 15/12, non i vecchi passi omonimi di PLAN.md.

1. **Prima la lettura (R32, CMP-059).** Ripetere nella GUI la conversazione del 2–3/12 usata nel prototipo: 227 operazioni, 202 fra due richieste, cinque domande. Confrontare a parità di larghezza il turno vivo e quello riaperto. Il prototipo ha un riepilogo per turno e gruppi chiusi; ToolGroup.svelte:279,487–503 apre l’elenco completo con scorrimento interno. Mostrare le ultime cinque attività in diretta, poi una riga espandibile con conteggio, esito ed errori. Conservare il dettaglio e la scelta manuale. Non contare il ragionamento come chiamata, non dedurre parallelismo dalla sola vicinanza temporale. Verificare anche errore di un subagente senza progressi (VSUB-009) e attese di lavoro in background (ATT-003). Modello e statistiche restano in fondo, niente intestazione Studio ripetuta.

2. **Orientamento (CMP-059, PERF-011, S25, ex S27).** Mantenere richiesta fissata, tacche, anteprima, trascinamento, tastiera e ritorno. La demo distingue anche codice, attività e risposte alle domande; timeline.ts:17,57–70 distingue solo utente, assistente e domanda. Prima decidere quali blocchi visibili aggiungere senza una seconda barra. Su 100 turni saltare al primo, trovare un blocco di codice, rispondere a una domanda e tornare alla stessa riga dopo espansioni. Chat.svelte:664–736 allarga la finestra fino alla destinazione, il ritorno può ripiegare sui pixel. Misurare righe montate e fluidità prima di cambiare la finestra. Separare micro-scroll accidentale (oggi riaggancio dopo 10 s di inattività durante lo streaming) da lettura intenzionale, selezione e salto: proposta di non interrompere questi ultimi. Primo non letto e ripresa persistente sono scelte distinte, non già approvate.

3. **Risposte e domande (CMP-007, 036–044, 060, ASK-006/009/013/014, S24, S28).** Confrontare AskTrace.svelte:35–68 con il riepilogo espandibile della demo: rendere rileggibili domanda intera, scelta, nota e foto. Preservare Ask al posto del campo, riduzione con bozza, stato integrato senza zeri. Verificare ultima frase allo stop, lettore di schermo, copia attraverso badge, selezione durante lo streaming. Ex S07: citare in ordine due estratti distanti, comando fallito con esito e task, note e rientri, anche da tastiera; verificare anteprima, trascinamento, annulla e un solo invio senza alterare la coda.

4. **Composer e colonna (CMP-001…035, 045…058, 060–061, S81).** Conservare progetto fisso, percorso normale senza passaggi, testo adattivo, pill leggibili, frase interattiva per i task, ruolo, logo provider, barre e slider nel tema. Confrontare chat vuota e avviata, bozza iniziale e risposta sospesa al ritorno da un task, salvataggio fallito e riavvio. Provare 500 parole, cinque foto, colonna stretta, temi e movimento ridotto. Ex S01–08: verificare dettato HEX e ordinali, oscuramento definitivo, cattura su Mac/Windows anche con permesso negato, ispezione del payload e assistente con consenso. OCR, selettori parziali dei documenti e trasferimento bozza ad altro progetto esclusi dalle decisioni CMP-002/047/050. La rimozione delle schede non chiude i requisiti.

Restano autonome S26 (ripresa del lavoro), S29 (evidenze), S30 (gesto di diramazione) e le parti non assorbite di S09/21/22/23/33/35/37/40/59/70/72/81. Non ampliare il redesign a queste funzioni senza decisione. Registrare per ogni scenario esito reale e prova, distinguendo desktop e simulazione. [sessione 01a28421]

Aggiornamento 17 dicembre: implementati i correttivi alla chat e verificati gli scenari browser elencati in docs/requisiti/composer.md, § Verifica parziale del 2026-12-17. Restano da verificare su desktop persistenza dopo riavvio, cattura e permessi, consegna reale, accessibilità e fluidità. Non considerare chiuse le decisioni aperte sul dettato o gli scenari non provati. [sessione 01a28421]

Abbonamento ai subagenti condiviso nel processo omp: oggi la chat visibile riafferma 'progress' all'avvio dei task (CMP-071); resta da arbitrare nell'host (src-tauri/src/rpc) quale consumatore vince, perché rpc_send non conosce il consumatore. [sessione 01a289ba]

Remote mobile, R-REM-04: i limiti di 700 px a 390×844 e 520 px a 375×667 valgono sul viewport CSS o nella PWA installata con le aree sicure? Nell'app installata su iPhone con notch (47 + 34 px) testata e composer da soli lasciano circa 650–670 px, quindi il limite non si può rispettare. (2026-12-19) [sessione 01a28dc1]

Git (S54): quando la versione provata non coincide più con l’ultimo commit, come la identifica Maurizio? Su Studio delega push e Nightly, altrove commit e push; verifica il risultato e chiede una correzione o un ritorno indietro in un nuovo lavoro. [sessione 01a292af]

Storico (S26, S54, RSE-001…007): valutare con la colonna delle sessioni storiche di omp se unire gli elenchi di sessioni e lavori. Resta da scegliere il punto di ingresso; nessuna fusione approvata. [sessione 01a292af]

Studio deve rispondere al protocollo del demone Tern (TERN_PANE_SOCKET) per avere il browser dell'agente dal vivo con l'omp pubblico (Gate R23)? Rischio: protocollo interno a Tern. Vedi ricerca/tern/tern-per-studio.html, voce J02. [sessione 01a292b3]

Ask S31–S34: adottare la vista di Tern con un campo aperto e risposte ripiegate, più «Espandi tutto»? Distinguere le proposte intatte dalle risposte modificate. Restano vincolanti modulo unico e invio esplicito (ASK-002/003). Da definire come chiedere chiarimenti senza inviare la bozza. [sessione 01a29498]

Ask S31–S34 — Risolta la scelta della vista: compatta con «Espandi tutto», priorità allo spazio della domanda e riepiloghi di due righe. Resta aperto il chiarimento senza inviare la bozza. [sessione 01a29498]

Ask S33: risolta la scelta del chiarimento, non serve interrompere il modulo. Restano da verificare la consegna del dubbio su un campo obbligatorio e la provenienza dei valori attuali nel runtime. [sessione 01a29498]

Ask, confronto v5/5B: preferire il voto immediato con le frecce della v5 o la navigazione neutra con voto 1–3 e decisioni a fianco della 5B? La 5B non sostituisce le scelte approvate. [sessione 01a29498]

Studio Design: come rappresentano e consegnano il design Figma, Paper e strumenti simili (ricerca in corso); forma della regola di traduzione per progetto; cutover dei requisiti R-LAB e ANT verso Studio Design. [sessione 01a2991c]

Browser: serve ancora un Chromium dentro Studio (BRW-001…005) ora che il pannello live è stato rimosso? Sostituisce la domanda del 2026-11-11 su browser-live-v1. [sessione 01a2a3ad]

Sito di presentazione: serve un indirizzo dell'utente al posto di omp-studio.pages.dev, usato ancora in `site/astro.config.mjs`, `robots.txt` e `sitemap.xml`. L'elenco dei modelli gratuiti non ne dipende più. [sessione 01a2a84a]

- Grafica 2.0: quale barra (sobria o marcata), quali proposte C1–C10 e K1–K8, e se creare il tema facoltativo Pietra. Da decidere prima delle immagini delle novità della 2.0.0 (task 7b14007d). Anteprima: proto/studio-2-0-grafica.html. [sessione 01a2aeb7]

Studio Design: il ritmo dedicato in una corsia propria (SD-001) non è implementato; valutare se serve ancora ora che c'è «Rendi interattiva» con un agente a parte. [sessione 01a2b191]

2026-12-27 — Task nella GUI (CMP-003, 062, 066, 079). Discussione prima di anteprime interattive e codice. L’utente vuole mantenere il linguaggio naturale, creare con un clic anche a chat vuota e durante il lavoro, evitare il selettore Chat ambiguo e il campo in fondo senza coda, trovare le direttive con /. Da chiarire: nuovo task distinto dalla conversione del testo, modifica e ritorno alla chat, task lunghi e conseguenze del salvataggio con auto-avvio. [sessione 01a2b8a1]

2026-12-27 — Task GUI, precisazione utente: nel 90% dei casi sa prima di scrivere che vuole un task. Priorità a creazione diretta e appunto veloce con impostazioni predefinite, da rivedere prima di avviarlo. Conversione del testo chat disponibile ma discreta. Selettore sopra il campo vuoto da valutare, non approvato. Da chiarire se il salvataggio rapido consenta auto-avvio. [sessione 01a2b8a1]

27/12 — Proposta utente, da discutere: preparazione facoltativa dei task al salvataggio con modello economico o gratuito, configurabile per progetto. Riscrittura secondo le indicazioni dei modelli di destinazione, contesto e riferimenti ai file, suggerimenti di skill e direttive. Confronto originale/proposta in due colonne e scelta all’avvio. Chiarire accesso al progetto e avvii automatici. [sessione 01a2b8a1]

- 2026-12-28 — Aggiornare iroh-relay sul VPS da 1.4.1 a 1.7.0? Consigliato: dalla 1.4.2 correzioni di sicurezza nelle dipendenze e disconnessioni del relay. Prima il relay, poi la libreria iroh dentro Studio come lavoro separato. Da provare: collegamento dall'ufficio dietro Nginx Proxy Manager, perché la 1.6.0 lega l'handshake all'indirizzo del relay. [sessione 01a2bc01]

Studio Design come dialogo (2026-12-28), da decidere con Maurizio: «io voglio che design sia uno strumento di dialogo visivo tra me e l'agente». Nella sessione 01a2bdd2 le tavole del selettore modelli sono state scritte in /tmp e provate nel browser dell'agente prima di arrivare in Design. Cause: la guida vieta il browser ma nessuno strumento prova clic e testo; htmlPath non si vede in costruzione (SD-031 contro SD-036); la scheda di un design nuovo si apre solo dopo il primo salvataggio; nessuna regola separa disegno e codice. Proposte: bozza subito, prova interattiva dentro Studio, codice solo dopo la scelta. Non approvate. [sessione 01a2be3b]

2026-12-28 — Actions e tempi di build, indagine senza modifiche al codice. Il repository è pubblico: i runner standard sono gratuiti, i circa 2.950 minuti di dicembre sono consumo lordo (importo netto da confermare nella pagina di fatturazione). Cause misurate: 1) publish-nightly.mjs avvia il cloud solo dopo la pubblicazione locale, quindi i due tempi si sommano; 2) release-bundle viene salvata sotto refs/tags/vX e un altro tag non può leggerla: ogni stabile compila da zero; 3) i job macOS della 2.0.0 e del primo giro 2.0.1 sono stati annullati dopo 15 minuti. Proposte da approvare: cloud in parallelo alla build locale, cache stabile creata su main, test macOS della stabile sul Mac. Runner self-hosted sconsigliati sul repository pubblico. [sessione 01a2be68]

2026-12-28 — Due risparmi lasciati alla corsia che lavora sulle build: in `scripts/nightly-rust.mjs` il passo `cargo test --doc` ricompila la libreria per eseguire zero esempi (58 s misurati); in `vite.config.ts` `emitTsDeclarations` costa circa 8 s a ogni build e nessuno usa quei file. [sessione 01a2be82]

2026-12-29 — Studio Remote: prototipo interattivo completo («Remote completo» nel design remote-schermata-principale) in attesa di conferma dell'utente prima di specifica e codice. Correzione R-REM-40 parcheggiata in [Unreleased]. Fuori dal prototipo: vista da 1024 px. [sessione 01a2c255]

2026-12-29 — Studio Remote, confronto del prototipo con T3 Code iOS, Codex nell'app ChatGPT, Claude Code e Cursor (rapporti locali in ricerca/confronto-remote/). Proposte da decidere: sezione «Al lavoro» con i rami di tutti i progetti in cima alla Home; avvio di una nuova chat in basso; Stop raggiungibile con una bozza scritta (cambierebbe R-REM-29); modifiche del ramo con commenti sulle righe. Difetti riprodotti nel prototipo: bozza condivisa fra progetti, domanda aperta annullata scrivendo un messaggio. [sessione 01a2c255]

Tabelle in chat (GRA-016, Design «Tabelle in chat» V1, 30/12): quali contenuti rendere come spiegazioni, elenchi di lavoro o esiti invece della griglia? Maurizio preferisce il menu integrato per le tabelle; ricerca e download non meritano spazio fisso nelle risposte discorsive. Da decidere sui casi reali, non solo sul numero di righe. [sessione 01a2c6a6]

Studio Design — Conviene accettare in publish_boards componenti Svelte 5 e React da file o in memoria, con props e tema, conservando la pagina compilata senza avviare l’app? Da valutare su componenti reali con import locali e stato applicativo. Proposta non approvata. [sessione 01a2cb15] [superseded by: SD-049…051, approvati e implementati il 31/12/2026, 2026-12-31]

31/12/2026 — Lag con più agenti (PERF-001/002/011/020). Separare sessioni su più rami da figli dello stesso task. Mac, perf-trace.log, intervallo tra gli avvii di 2.0.3-nightly.1 e .2 [1798703508070,1798706693968): 1.302 processi Git, 252 cache-miss e 21 cache-hit; 39 marche git-state read entro 500 ms dalla precedente sullo stesso percorso. Uso reale, non quiete né prova di duplicazione. Nella 2.0.2, 11 cambi progetto (mediana 138 ms, massimo 372), nessuna misura equivalente di cambio ramo. Mancano per lo stesso intervallo numero di agenti, latenza di digitazione, frame persi e causa dei refresh. Riprendere lo scenario WKWebView di PERF-020 includendo progressi, wait e scritture, con controllo su WebView2; non confondere tempi IPC con blocchi UI. [sessione 01a2cb46]

2026-12-31 — Build in background, richiesta di Maurizio: «sarebbe meno un problema per me [se] avvenissero in background […] studio che […] gestisce in background. Io nel frattempo posso fare nuove aggiunte». Vincolo trovato: publish-nightly.mjs lavora nella copia dell'utente e si annulla se i sorgenti cambiano durante la build. Base riusabile: il motore di «Esegui su macchina» (link/exec.rs, R-MI-36) ha già worktree staccato a commit fisso, log, stato e annullamento, ma accetta solo richieste da un'altra macchina abbinata. Proposta da approvare: estenderlo alla macchina locale, con stato in barra, registro, Ferma e notifica finale. [sessione 01a2ccc2]

Instabox per le corsie (R-MI-13/41): il risparmio sulle verifiche si traduce in meno attesa su un lavoro completo? Una prova su 6899769: npm test (23 file, 253 superati) 5,660 s sul Mac e 10,327 s via Instabox Free; npm run check sul Mac 22,625 s da solo e 21,630 s durante i test remoti (0 errori, 24 avvisi). Confronto con esecuzione locale seriale, non con agenti concorrenti. DeepSeek gratuito da Linux ha incontrato il limite di utilizzo; nessun account AI trasferito. Prima di abilitare altri provider resta da misurare una corsia vera, inclusi avvio e rientro dei commit. [Prova Instabox del 31/12/2026, commit 6899769]

Aggiornamento Instabox (R-MI-13/41): DeepSeek via OpenCode Go funziona con il proxy per opencode.ai. A parità di sorgenti e prompt, una diagnosi con tre test in parallelo al controllo Svelte ha richiesto 21,605 s sul Mac contro 21,658 s distribuendo il lavoro. Una misura per assetto, VM già pronta; resta aperto il caso di più rami pesanti con pressione sulla memoria, non simulato da questa prova. [Prova comparativa del 31/12/2026, sorgenti 6899769]

Impostazioni (IMP-001), Studio Design V1 «Impostazioni · Revisione delle 24 voci»: scegliere per schermata tra A diretta, B per obiettivi e C con dettaglio, partendo da Generale. Da decidere la sede di invio, canale aggiornamenti e report. Nessuna rimozione autorizzata. [sessione 01a2d127]

Impostazioni, Assistente V4 (2027-01-01): proposto di spostare la scelta di Intelligenza locale (LOC-001) da Processi in background ad Assistente, accanto ai modelli dei messaggi, con nomi Solo omp, Automatica, Solo Mac. Da confermare. In Processi in background resterebbe un collegamento. [sessione 01a2d127]

Risolta la domanda su LOC-001: approvata la collocazione in Assistente V4, con rimando da Processi in background. [sessione 01a2d127]

Impostazioni 19 · GitHub V3 (2027-01-01): Maurizio dubita che serva l’elenco dei progetti locali. Proposta: tenerlo richiuso in fondo alla variante A, con utente/repository in primo piano e senza scorrimento interno. Da confermare variante ed elenco. [sessione 01a2d127]

Impostazioni 20 · Processi in background V2 (2027-01-01): da scegliere A vista unica, B con esempio, C solo prestazioni con i titoli spostati in Assistente. Proposto il nome Titoli e prestazioni (Prestazioni in C) e lo spostamento della voce dal gruppo Progetti ad Attività e diagnosi. [sessione 01a2d127]

Risolta la scelta su Impostazioni 20: variante C, congelate Prestazioni V3 e Assistente V6. [sessione 01a2d127]

Dispositivi, primo collegamento al server: remoteStore.pair (src/lib/remote/remoteStore.svelte.ts) non ha piu chiamanti nella UI dal ridisegno 1268a39c. Un computer mai abbinato puo salvare indirizzo del server ma non inserire il codice host: Studio Remote non si configura da zero. README, relay/README e PWA citano ancora Impostazioni, Controllo remoto. Difetto segnalato, non corretto. Seconda domanda: il collegamento fra computer chiede un relay iroh anche nella stessa rete (link_configure, link_discovery_start); valutare il collegamento locale senza server. [sessione 01a2d127]

Accesso agenti da un altro computer (richiesta di Maurizio: Hermes sul server Linux, Studio sul Mac). Proposta nel prototipo impostazioni-22: MCP stdio su SSH. Il client lancia ssh verso il Mac e una chiave dedicata, con comando forzato e opzione restrict in authorized_keys, avvia solo studio-mcp.mjs: il processo gira sul Mac con lo stesso utente, quindi il socket locale resta invariato e Studio non apre porte (coerente con F3 e R-AGA-02). Da provare: percorso assoluto di Node nelle sessioni SSH non interattive, Login remoto attivo, chiave host, Windows con OpenSSH, cancellazione della riga alla revoca. Limite: Mac acceso, Studio aperto e raggiungibile via rete o Tailscale. Alternativa futura: passare dal server di Studio, che richiede sviluppo e una modifica di R-AGA-02. [sessione 01a2d127]

Studio Doctor, permessi di macOS (richiesta di Maurizio): oggi si legge solo Registrazione schermo e solo quando si cattura (capture.rs, CGPreflightScreenCaptureAccess). Da realizzare: lettura di Accesso completo al disco (prova di apertura di un file protetto), Accessibilità (AXIsProcessTrusted), Microfono, Notifiche; Rete locale non è leggibile con certezza. macOS attribuisce a Studio i processi che avvia (omp, agenti, terminale): verificare dal vivo. Registrazione schermo e disco valgono dopo il riavvio. Azzeramento di un permesso bloccato con tccutil reset da provare; serve quando cambia la firma dell app. [sessione 01a2d127]

Catalogo modelli: CatalogTab.svelte considera Gratis ogni modello con prezzo zero e non legge pricingStatus. Con il catalogo del 2027-01-01 sono 44 modelli con prezzo ignoto o variabile (41 di Cursor, 2 di OpenCode Go, 1 di Apple), quindi il filtro Gratis mostra modelli che non lo sono. Difetto segnalato, non corretto; setup_roles/catalog.rs legge già il campo. [sessione 01a2d127]

Difetto: con la quota finita, Scegli un altro modello (Chat.svelte, onChooseModel) e /model senza argomenti (+page.svelte) aprono il catalogo nelle Impostazioni senza callback di selezione: si possono cambiare solo i ruoli e la chat resta bloccata. Dovrebbero aprire il selettore del composer e riprendere la chat. Segnalato, non corretto. [sessione 01a2d127]

**Apple Intelligence fra i provider?** Raccomandazione in attesa di conferma: toglierla da Provider e dai selettori dei ruoli, e tenerla in Assistente. In omp 19.9.1 apple/on-device ha 4,1K di contesto, troppo pochi per un agente; Studio la usa già in modo diretto (src-tauri/swift/apple_model.swift) con le tre scelte di LOC-001. [sessione 01a2d127]

Accesso agenti, seguito della proposta SSH di impostazioni-22: per MCP Streamable HTTP in LAN decidere fra un nome DNS con certificato pubblico gestito (solo URL e token, infrastruttura esterna ma niente relay) e un certificato locale riconosciuto solo dal client (Hermes: ssl_verify con file PEM). Fonte: scelta di Maurizio «explore» nel modulo sulla LAN. [sessione 01a2d65f]
