# Requisiti — Browser Studio

Registro dei requisiti concordati con l'utente. Decisione e alternative scartate: `docs/DECISIONS.md`, «Gate R23 sospeso: Chromium posseduto da Studio». La specifica tecnica storica (S38-S47) è `docs/BROWSER-STUDIO.md`.

## Pagina dal vivo (non implementata)

Il pannello di S38-S47 è stato rimosso il 2026-12-23. I requisiti restano validi per un eventuale motore Chromium dentro Studio, da progettare da zero.

| ID | Requisito | Fonte | Scenario | Stato |
|---|---|---|---|---|
| BRW-001 | La pagina mostrata nella colonna centrale è nativa e interattiva (clic, tastiera, scorrimento, selezione, appunti, IME), non un'immagine trasmessa. | 2026-11-12: «a me di guardare un video invece di una pagina interattiva non potrà mai essere utile! serve assolutamente che sia tutto interagibile» | L'utente apre una pagina, seleziona testo, lo copia, scrive in un campo con accenti: tutto si comporta come in un browser. | attivo |
| BRW-002 | L'agente pilota la stessa pagina con pieno controllo e riceve il feedback del tool, come con il tool `browser` standard di `omp`. | 2026-11-12: «serve anche che l'agente abbia pieno controllo e ottenga feedback da strumento come fa col browser normale» | L'agente naviga, clicca, compila, legge console e screenshot della pagina che l'utente vede, senza finestre esterne. | attivo |
| BRW-003 | macOS ha lo stesso livello di funzione di Windows. | 2026-11-12: «almeno Mac mi interessa allo stesso livello» | Gli scenari BRW-001 e BRW-002 passano su Windows e su macOS. | attivo |
| BRW-004 | Anteprima (`studio_preview`), Laboratorio e siti veri usano un solo motore browser. | 2026-11-12: «perché dovremmo fare 3 interfacce e strumenti diversi di browser tra anteprima, prototipo lab e questo?»; scelta «tutto nel Chromium gestito» | Un prototipo del Lab e un'anteprima si aprono nella stessa superficie dei siti e l'agente li collauda con il tool `browser`. | attivo |
| BRW-005 | Nessuna modifica al runtime `omp`: si usa solo ciò che offre l'`omp` pubblico (es. `browser.cdpUrl`). | 2026-11-12: scelta «Studio avvia Chromium… il runtime non va toccato» | Con l'`omp` installato dall'utente, senza build personalizzate, BRW-002 funziona. | attivo |

## Percorso dell'agente nel browser (S66, S67)

Fonte: modulo unico del 2026-12-23 (sessione `01a2a3ad`), scelte `chat_e_vista`, `ultimo_visibile`, `nascondi_sensibili`, `correggi` e `ripeti`.

**Base.** L'agente usa il browser dentro le celle `eval`. omp comunica a Studio l'elenco ordinato delle azioni (`statusEvents`), gli errori e gli screenshot. Non comunica la posizione dei clic né quanti elementi corrispondono a un selettore, e Studio non può fermare un'azione.

| ID | Requisito | Scenario | Stato |
|---|---|---|---|
| BRW-006 | La scheda in chat mostra il percorso al posto del codice: passi numerati, screenshot al passo in cui sono stati scattati, passo fallito con il motivo. Il codice resta apribile. Vale anche per le sessioni passate, senza rieseguire nulla. | Apri una scheda con un clic fallito: si vedono i passi, il motivo e gli screenshot. | attivo |
| BRW-007 | L'ultimo screenshot del turno si vede in chat senza aprire la scheda. | A fine turno lo screenshot è visibile sotto il gruppo chiuso, con numero di passi ed errori. | attivo |
| BRW-008 | Una vista grande unisce tutte le celle del turno: passi a sinistra, schermata a destra, frecce per scorrere. Su un passo senza scatto dichiara quale schermata sta mostrando. | Turno con due celle: un solo elenco; ↑/↓ cambia passo, ←/→ passa da uno screenshot all'altro. | attivo |
| BRW-009 | «Segnala un problema» porta lo screenshot nel composer con pagina e passo e apre l'editor foto. Sostituisce «Dallo scatto al sorgente» (M686): il componente lo cerca l'agente. | Dalla vista si segna un punto e la bozza contiene testo e immagine; nulla parte da solo. | attivo |
| BRW-010 | «Ripeti la prova» prepara nel composer i passi da rifare, con gli ultimi screenshot per il confronto e la richiesta di fermarsi prima di effetti reali. È un'istruzione all'agente, non un blocco garantito. La invia l'utente. | Il composer contiene i passi e fino a quattro screenshot; la bozza già presente resta. | attivo |
| BRW-011 | I valori scritti si vedono, tranne quelli in campi che sembrano password, token o codici. Nel dubbio (elemento preso per numero) il valore è coperto. Vale per percorso, errori, indirizzi e richiesta di ripetizione; il codice grezzo resta com'è. | Un campo `#password` mostra «valore nascosto», anche se il passo fallisce. | attivo |
| BRW-012 | Uno screenshot che non si può abbinare con certezza a un passo è mostrato a parte e dichiarato tale. | Una cella produce due immagini ma registra uno scatto: nessuna finisce sul passo sbagliato. | attivo |
| BRW-013 | 2027-01-01, utente: «uno switch nelle impostazioni che fa scegliere all'utente se tenerlo solo il chat o metterlo anche in design». Solo chat di default; la scelta persiste. | Attivando lo switch la scheda resta in chat e il percorso si apre anche in Studio Design nella stessa corsia, aggiornato con i nuovi scatti e affiancabile alla tavola. Disattivandolo resta solo in chat. | attivo |

### Proposte scartate

Confermate una per una nel modulo del 2026-12-23.

| Scheda | Motivo |
|---|---|
| M684, modulo prima dell'invio (S68) | Studio non può fermare il clic: un controllo che non blocca darebbe falsa sicurezza. |
| M681, selettore ambiguo | omp non comunica quanti elementi corrispondono. |
| M682, pagina intera senza cuciture | Lo scatto lo compone omp. |
| M683, contrasto segnato sullo scatto | Dalla sola immagine sarebbe una stima; l'agente può misurarlo sulla pagina. |

## Cutover del 2026-12-23

Rimozione confermata con una domanda dedicata nel modulo («Rimuovilo adesso»).

| Elemento | Esito | Destinazione o motivo |
|---|---|---|
| BRW-001…005 | mantenuti, non implementati | Valgono per un eventuale Chromium dentro Studio. |
| Pannello Browser della colonna centrale (S38-S47): stream, presa di controllo, inspector, dialoghi, file, registrazione, Chrome Relay | rimosso | Con l'`omp` pubblico non si attivava mai: il runtime che lo alimentava è andato perso. |
| Impostazioni → origini autorizzate | rimosso | Valevano solo per quel pannello. |
| Screenshot dell'agente | spostato | BRW-006, BRW-007, BRW-008. |

## Verifiche

| Data | Scenario | Risultato | Prova |
|---|---|---|---|
| 2026-12-23 | BRW-006…012, logica | Superato | `test/browser-path.test.ts`. |
| 2026-12-23 | BRW-006, 012 sui dati delle ultime 250 sessioni | 1.458 celle, 6.676 passi, 908 screenshot: 30 senza passo certo e dichiarati tali; un evento non riconosciuto; al massimo 1 ms per cella | Lettura diretta dei transcript. |
| 2026-12-23 | BRW-007…011, `Chat` vera in Chromium con sessione simulata | Superato: scheda, vista grande, frecce, valore coperto, segnalazione con editor foto, ripetizione accanto a una bozza; nessun invio | Prova nel browser della sessione corrente. |
| 2027-01-01 | BRW-013, SD-052: switch spento, acceso e di nuovo spento, apertura dalla scheda, affiancamento, pausa e ripresa su tre turni | Superato in WebKit con Chat, Generale e superficie Design reali, transcript simulato. Salvataggio su disco e cambio corsia nell'app installata da provare. | Prova Vite di questa sessione, lettura tramite `parseSettings`; 14 test `browser-path.test.ts` superati. |
| — | BRW-006…010 nell'app installata, con un lavoro vero e una sessione passata | Da provare | — |
