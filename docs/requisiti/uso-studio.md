# Uso di Studio — registro dei requisiti

## Fonti

- Utente, 2026-12-25: «voglio che studio raccolga statistiche di utilizzo di tutto ciò che è misurabile, quanti progetti, quante volte uso più rami, quante volte uso la companion, per cosa, quante volte rispondo a domande, quante volte agisco da remote, ma poi molto di più, quante volte apro file, quante volte apro file detti dall'agente, quante volte faccio creare anteprime, prototipi».
- Stesso messaggio, scopo: «voglio poter raccogliere statistiche complete di tutte le funzioni di studio per vedere in un mese quante vengono effettivamente utilizzate e su cosa possiamo poi migliorare».

Questo registro riguarda le funzioni di Studio. I consumi dei modelli (token, costi) restano nelle Statistiche di omp (IMP-010).

## Requisiti attivi

| ID | Requisito | Scenario |
| --- | --- | --- |
| USO-001 | Studio conta l'uso delle proprie funzioni: progetti, rami, Git, chat, domande, file, anteprime e prototipi, coda e automazioni, Companion, telefono e altri computer, pannelli e scorciatoie. L'elenco completo è `src/lib/usage/catalog.ts`. | Si usa una funzione dell'elenco e il suo conteggio sale di uno. |
| USO-002 | Si contano i gesti, non le letture automatiche: controlli periodici, ripristini all'avvio e aggiornamenti in secondo piano restano fuori. Un'azione non riuscita non conta. | Studio aperto e fermo: nessun conteggio nuovo. Un commit rifiutato non conta. |
| USO-003 | Di ogni gesto si sa da dove arriva: finestra principale, Companion, telefono, altro computer, agente esterno, automatico. | Si risponde a una domanda dalla Companion e a una dal telefono: compaiono separate. |
| USO-004 | Un file aperto distingue l'origine: albero, citato dall'agente, citato dall'utente, terminale, apertura rapida, usi di un nome, coda, sistema, altra macchina. | Si apre un file dall'albero e uno da una risposta dell'agente: due voci distinte. |
| USO-005 | L'uso di più rami è misurato: messaggi inviati con almeno due rami aperti nel progetto, sul totale dei messaggi. | Con due rami aperti si invia un messaggio: la quota sale. |
| USO-006 | La vista mostra anche le funzioni mai usate nel periodo e dichiara da quando i dati sono raccolti. Con meno giorni del periodo scelto lo dice, senza presentare un periodo parziale come completo. | Dopo tre giorni, la vista a 30 giorni dichiara tre giorni di dati. |
| USO-007 | Solo conteggi giornalieri sul computer, senza invii in rete. Mai testi, percorsi, nomi di file o argomenti dei comandi; dei progetti si conserva il nome. Si può disattivare la raccolta. | Si scrive `/btw testo`: resta solo `/btw`. Con la raccolta spenta nessun conteggio sale. |
| USO-008 | I computer abbinati in linea entrano nei totali; chi non risponde è dichiarato. | Con l'altro computer spento, i totali dicono che manca. |
| USO-009 | Il riepilogo si copia come testo, da dare all'agente per ragionare sui miglioramenti. | «Copia riepilogo» e si incolla in chat: usate, mai usate, provenienza. |

## Scelte fatte durante la realizzazione, da confermare con l'uso

- Conservazione: 400 giorni, per confrontare lo stesso periodo di un anno prima.
- Raccolta accesa di fabbrica: resta tutta sul computer.
- Il nome del progetto unisce le copie dello stesso progetto su più computer.

## Limiti dichiarati

- Un ramo o un prototipo può nascere da un clic o da uno strumento dell'agente: il conteggio non li distingue. Le richieste dell'agente alle corsie hanno una voce propria.
- Compattare una chat o creare un progetto dal telefono conta sia come azione da telefono sia, nella finestra, come la funzione eseguita.
- L'uso del terminale di omp non si vede: Studio lo ospita e non lo interpreta.

- Dal 2026-12-30 gli usi dei comandi ordinano anche la palette `/` (CMP-090). Contano pure le skill citate dentro una frase, i comandi immediati scelti dalla palette e le skill inviate dal Companion.

## Verifica

| Data | ID | Scenario eseguito ed esito |
| --- | --- | --- |
| 2026-12-25 | USO-002, 003, 005, 006, 007 | `test/usage.test.ts`: un comando rifiutato, una lettura e una chiamata in secondo piano non contano; provenienza delle risposte; messaggi con più rami; `/btw testo` lascia solo `/btw`; periodo parziale dichiarato. Rust `usage_ops`: somma giornaliera, raccolta spenta, conservazione. |
| 2026-12-25 | USO-006…009 | Vista reale in Chromium con IPC di prova, a 1000 e 640 px: un gesto fa salire il conteggio, a raccolta spenta resta fermo, computer spento dichiarato, filtro «Mai usate» e testo copiato corretti. |
| 2026-12-27 | USO-001, 004 | Studio installato, prova con l'utente: apertura dall'albero e poi dal badge in una risposta dell'agente. Entrambi i file visibili nell'editor. Prima nessun `file_open`; dopo, lettura in sola lettura dei totali di `usage_daily` per `feature`, `source`, `detail`: `main/tree` 1 e `main/chat_agent` 1. Superati il conteggio del gesto e la distinzione delle due origini. |
| — | USO-001, 003 | Restano da provare nell'app Companion, telefono e anteprime. |

**Cambiamento del 2027-01-02 (Impostazioni):** la pagina Uso di Studio e' stata assorbita da Statistiche; raccolta, elenco delle funzioni e cancellazione dei conteggi (`usage_clear`) sono li'.
