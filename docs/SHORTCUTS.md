# Scorciatoie da tastiera

*Italiano: questo file · English: [SHORTCUTS.en.md](SHORTCUTS.en.md)*

OMP Studio delega l'intero blocco di tasti e scorciatoie convenzionali (incluse quelle con `Ctrl` e `Alt`) al terminale PTY, tranne quando il fuoco e' nell'editor Monaco. In quel caso le scorciatoie di gestione file agiscono solo sul file attivo, senza intercettare input del terminale.

Le scorciatoie globali catturate dall'app vivono dietro il modificatore **`Ctrl+Alt`**, la navigazione schede **`Ctrl+Tab`** e la guida di aiuto **`Alt+H` / `Alt+K` / `F1`**, che non collidono con le combinazioni primarie di `omp`.

**Su macOS** le scorciatoie della superficie GUI indicate con `Alt+…` si usano con **`Ctrl+Opzione`** (`⌃⌥R`, `⌃⌥N`, `⌃⌥1`…): Opzione da sola scrive caratteri come `€`, `ç` e `ñ` e Studio non la intercetta. Siccome anche le scorciatoie globali usano `Ctrl+Opzione`, le due famiglie si separano per fuoco: col cursore nel composer vale la scorciatoia del composer (`⌃⌥N` = nuova chat), fuori vale quella globale (`⌃⌥N` = nuovo progetto).

| Scorciatoia | Contesto | Azione |
|---|---|---|
| `Alt+H` / `Alt+K` / `F1` | Globale | Apre la guida alle scorciatoie da tastiera con layout a 2 colonne e filtro |
| `Ctrl+Alt+N` | Globale | Nuovo progetto (apre selettore cartella) |
| `Ctrl+Alt+K` | Globale | Nuovo task nel progetto attivo |
| `Ctrl+Alt+S` | Globale | Apre una chat Scratchpad (temporanea, `--no-session`) |
| `Ctrl+Alt+P` | Globale | Nuovo prototipo libero nel Laboratorio |
| `Ctrl+Alt+U` | Globale | Apre e chiude il pannello consumi (quote) |
| `Ctrl+Alt+,` | Globale | Apre le impostazioni di Studio (Generale, Barra progetti, Editor & Terminale, Task & Agenti, Modelli) |
| `Ctrl+Alt+M` | Globale | Apre le impostazioni direttamente sulla sezione Modelli (Ruoli, Catalogo, Provider) |
| `Ctrl+Alt+D` | Globale | Apre Studio Doctor (autodiagnostica di salute ambiente e provider AI) |
| `Ctrl+Alt+T` | Globale | Apre e chiude la vista aggregata dei task in attesa su tutti i progetti |
| `Ctrl+Alt+A` | Globale | Passa tra la superficie TERMINAL e la superficie GUI conservando la sessione |
| `Ctrl+Alt+B` | Globale | Mostra o nasconde la barra laterale (File, Git e storico, Coda) |
| `Ctrl+Alt+L` | Globale | Cicla la modalita di layout della finestra (`Auto` → `Orizzontale` → `Verticale`) |
| `Tab`, poi `←` / `→` o `↑` / `↓` | Divisore dei pannelli a fuoco | Regola di 10 px lungo l'asse del divisore; `Maiusc` aumenta il passo a 40 px |
| `Home` / `End` / `Invio` | Divisore dei pannelli a fuoco | Dimensione minima / massima / ripristino predefinito (come doppio clic) |
| `Ctrl+Alt+C` / `Ctrl+Alt+R` | Globale | Apre e chiude la finestra Companion |
| `Ctrl+Tab` | Globale | Passa al progetto aperto successivo, nell'ordine mostrato in barra. Un progetto su più macchine conta una volta sola e si apre sulla copia che aspetta una risposta, altrimenti sull'ultima usata. Vale anche col cursore nel composer |
| `Ctrl+Shift+Tab` | Globale | Passa al progetto aperto precedente. Vale anche col cursore nel composer |
| `Ctrl+1` … `Ctrl+8` / `Ctrl+9` | Globale | Apre il progetto in quella posizione della barra; `Ctrl+9` l'ultimo. Tenendo premuto `Ctrl` da solo per un istante compaiono i numeri sulle tessere. Su macOS `⌘1` … `⌘9` |
| `Ctrl+Alt+Freccia Giù` / `Ctrl+Alt+Freccia Su` | Globale | Sul progetto aperto su più macchine, passa alla copia della macchina successiva o precedente; le macchine spente si saltano |
| `Ctrl+Alt+Freccia Destra` | Globale | Se il progetto attivo ha corsie secondarie, passa alla corsia successiva; altrimenti al progetto aperto successivo |
| `Ctrl+Alt+Freccia Sinistra` | Globale | Se il progetto attivo ha corsie secondarie, passa alla corsia precedente; altrimenti al progetto aperto precedente |
| `Ctrl+Alt+Maiusc+Freccia` | Globale | Sposta la tessera del progetto attivo a destra o a sinistra (ordinamento manuale) |
| `Ctrl+P` | Superficie GUI | Cicla sequenzialmente tra i ruoli configurati (`default` → `plan` → `smol`...) |
| `Ctrl+B` | Superficie GUI, riquadro «A margine» | Apre e chiude il riquadro delle domande a margine (`/btw`) sopra il composer; nel riquadro `Invio` invia, `Maiusc+Invio` va a capo, `Esc` chiude e la domanda continua nel vassoio. Su macOS anche `⌘B` |
| `Alt+R` | Superficie GUI | Apre il menu rapido di selezione del ruolo con filtro e navigazione |
| `Alt+P` | Superficie GUI | Apre il catalogo modelli con filtro rapido e navigazione tastiera |
| `Alt+M` | Superficie GUI | Apre il menu di selezione del livello di thinking (ragionamento) |
| `Alt+T` | Superficie GUI | Cicla direttamente il livello di thinking (`off` → `max`) |
| `Alt+C` | Superficie GUI | Interrompe l'agente anche se aspetta un lavoro in background; se non sta lavorando, cancella il testo scritto. Se non si ferma, una seconda pressione forza l'arresto |
| `Ctrl+C` | Superficie GUI | Interrompe l'agente anche se aspetta un lavoro in background (quando non c'è testo evidenziato); se non si ferma, una seconda pressione forza l'arresto |
| `Alt+E` | Superficie GUI | Mette a fuoco il campo di scrittura del Composer |
| `Alt+N` | Superficie GUI | Apre una nuova chat nel progetto attivo |
| `Alt+Maiusc+P` | Superficie GUI | Accende e spegne la modalita' Piano della chat (come `/plan` e la pillola «Piano» del composer; nel Terminale vale l'`app.plan.toggle` di omp). Su Mac `Ctrl+Opzione+Maiusc+P`. Non attiva nel Laboratorio |
| `1` … `4` | Scheda di approvazione del Piano | Sceglie la strada di esecuzione (nuova sessione, nuova corsia, compatta e continua, mantieni il contesto) |
| `Ctrl+Invio` | Scheda di approvazione del Piano | «Approva ed esegui» sulla strada scelta |
| `/` | Composer GUI | Apre la palette dei comandi slash disponibili |
| `/` | Editor task | Cerca anche le direttive: selezionandone una la attivi o la rimuovi senza inserirla nel testo |
| `Invio` | Editor task | Va a capo; con la palette aperta sceglie la voce evidenziata |
| `Ctrl+Invio` / `⌘+Invio` | Editor task | Salva e torna alla chat senza avviare il task |
| `Esc` | Editor task | Chiude prima il menu o l'anteprima; altrimenti salva e torna alla chat |
| `@` | Composer GUI, editor task, Companion | Apre la palette dei file del progetto; nella Companion dopo `#progetto` |
| `#` | Companion | Sceglie il progetto di destinazione del task |
| `Ctrl+Invio` / `⌘+Invio` | Campo superiore della Companion | Accoda la richiesta al progetto indicato; non invia un seguito nella conversazione |
| `Ctrl+Invio` / `⌘+Invio` | Campo sotto la risposta nella Companion | Invia il messaggio alla conversazione letta; non accoda il testo del campo superiore |
| `Alt+1` … `Alt+6` | Composer GUI | Precompila il composer con il suggerimento in quella posizione (non invia) |
| `Invio` | Composer GUI | Invia con la modalità predefinita; con la palette aperta seleziona il comando evidenziato |
| `Alt+Invio` | Composer GUI | Invia con la modalità di accodamento alternativa (opposta al default) |
| `Alt+Freccia Su` | Composer GUI, bozza vuota | Richiama nell'editor l'ultimo messaggio in coda (prima i follow-up, poi gli steer) |
| `Maiusc+Invio` / `Ctrl+Invio` | Composer GUI | Inserisce una nuova riga |
| `Esc` | Composer GUI | Chiude palette/menu/modale aiuto |
| `Invio` | Composer in ripetizione (`/loop`) | Avvia la ripetizione (`Maiusc+Invio` va a capo) |
| `Esc` | Composer in ripetizione (`/loop`) | Chiude il menu della pillola o esce dalla modalità ripetizione; a ripetizione avviata la mette in pausa a fine giro |
| `Alt+I` | Anteprima del Laboratorio | Attiva o spegne «Punta» (Indica e disegna); `Maiusc+clic` aggiunge l'elemento alla nota aperta, `Esc` esce |
| `Ctrl+0` | Diagramma a fuoco | Adatta il diagramma alla finestra |
| `→` / `←` | Diagramma con percorso attivo | Passo successivo (non sceglie ai bivi) / precedente; `Esc` chiude il percorso |
| `←` / `→` / `Esc` | Studio Design, tavola aperta | Tavola precedente / successiva; `Esc` torna alla griglia, come il doppio clic fuori dalla tavola. Dentro il prototipo valgono se non li usa lui |
| `Ctrl++` / `Ctrl+-` | Studio Design | Ingrandisce / riduce, anche col fuoco nel prototipo. Su Mac `⌘+` / `⌘-` |
| `Ctrl+0` | Studio Design | Alterna 100% e adattato allo spazio, come il clic sulla percentuale. Su Mac `⌘0` |
| `Ctrl`+rotella / pizzico | Studio Design | Zoom fermo sul puntatore. Su Mac anche `⌘`+rotella |
| `Spazio`+trascinamento / tasto centrale | Studio Design | Sposta la griglia o la tavola aperta. Nei campi di testo e sui pulsanti del prototipo `Spazio` resta loro |
| `Ctrl+PagSu` / `Ctrl+PagGiù` | Studio Design, tavola aperta | Tavola precedente / successiva, anche mentre si scrive in un campo. Su Mac `Ctrl+Fn+↑` / `Ctrl+Fn+↓` |
| `Ctrl+O` | Editor / Globale | Apre uno o più file tramite il selettore del sistema operativo |
| `Ctrl+S` | Editor | Salva il file corrente e lo notifica |
| `Ctrl+W` | Editor | Chiude il file corrente |
| `Ctrl+F4` | Editor | Chiude il file corrente |
| `Click destro` / `Menu` / `Shift+F10` | Tessera progetto | Apre il pannello del progetto e lo tiene fissato (al posto del menu della WebView) |
| `Click destro` / `Menu` / `Shift+F10` | Campi di testo / Input | Apre il menu contestuale di modifica (Annulla, Ripeti, Taglia, Copia, Incolla, Seleziona tutto) |
| `Shift+F12` | Editor di codice | Trova usi: cerca nel progetto il nome sotto il cursore e mostra i risultati al posto dell'albero |
| `Click destro` / `Menu` / `Shift+F10` | Editor di codice | Apre il menu contestuale Monaco (Chiedi all'agente, Trova usi, Annulla, Ripeti, Taglia, Copia, Incolla, Seleziona tutto, Salva, Diff) |
| `Click destro` / `Menu` / `Shift+F10` | Schede aperte (Tab) | Apre il menu della scheda (Salva, Diff, Copia percorso, Mostra in Esplora file/Finder, Chiudi, Chiudi gli altri) |
| `Click destro` / `Menu` / `Shift+F10` | Albero dei file (File/Cartella/Radice) | Apre il menu del file o della cartella (Nuovo file/cartella, Aggiorna, Apri nel terminale, Mostra nel file manager, Rinomina, Sposta nel Cestino) |
| `Click destro` / `Menu` / `Shift+F10` | Terminale PTY | Apre il menu contestuale del terminale (Copia, Incolla, Seleziona tutto, Pulisci visualizzazione) |
| `Freccia Giù` / `Freccia Su` / `Home` / `End` | Menu contestuale aperto | Naviga ciclicamente tra le voci del menu contestuale |
| `Invio` / `Spazio` | Menu contestuale aperto | Esegue la voce di menu selezionata |
| `Esc` | Popover / Dialog | Chiude la finestra modale aperta |
*Nota: all'interno del terminale `Ctrl+S`, `Ctrl+W` e `Ctrl+F4` non gestiscono i file dell'editor: vengono inviati all'agente se supportati, o restano soggetti al comportamento del terminale nativo.*

*Nota sui suggerimenti di prompt: la numerazione `Alt+1` … `Alt+6` e' posizionale: i suggerimenti fissi occupano le prime posizioni, quelli generati dal modello si accodano, e nessuna chip a schermo cambia numero quando arrivano i nuovi suggerimenti dinamici.*

Le dimensioni dei pannelli sono salvate per progetto e branch Git; ogni prototipo del Laboratorio ha un profilo separato. Le proporzioni orizzontali e verticali restano indipendenti. Restringere la finestra adatta la resa senza cancellare le dimensioni preferite.

Il passaggio Terminale/GUI riprende la cronologia della chat, ma riavvia il processo: con un processo attivo o input da conservare chiede conferma, perche' lavoro in corso e stato in memoria di tool, kernel o browser potrebbero andare persi. Annulla non interrompe la sessione.
