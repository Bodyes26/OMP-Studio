# Screenshot e video del README

Le immagini del README stanno in `assets/screenshots/` e vanno rifatte quando
l'interfaccia cambia in modo visibile (ultimo giro di catture: 1.10.0, novembre 2026, da
macOS). Servono l'app desktop vera e la finestra di Studio già aperta: niente cloud,
niente seconda istanza. La grafica attorno alle catture segue il sito (`site/`) ed è
generata: `python3 scripts/generate-readme-media.py` (numpy, Pillow, ffmpeg, pngquant).

## File

| File | Contenuto |
|---|---|
| `banner.en.jpg`, `banner.it.jpg` | Apertura del README, una per lingua: il pi della rovina in caratteri ASCII sopra la foto da pellicola, titolo del sito in Geist Serif e sottotitolo in Geist Mono ocra. Nessuna cattura: escono dallo script. |
| `screen_hero.png` | Finestra intera sul progetto demo (`omp-demo-app`), con albero file, editor e chat dell'agente. Cattura reale della Nightly installata. |
| `screen_rami.webp` | Barra dei rami e scheda pull request con controlli. Immagine dimostrativa con dati inventati. |
| `screen_remote.webp` | Studio Remote sul telefono: progetti e chat. Immagine dimostrativa con dati inventati. |
| `screen_lab.png` | Laboratorio sul progetto demo: prototipo TaskDeck con anteprima dal vivo accanto alla chat. Cattura reale della Nightly installata. |

Catture grezze in `ricerca/readme-media/` (fuori da git), con i nomi che lo script legge:
`window-hero.png`, `window-lab.png` (sola finestra, angoli arrotondati trasparenti,
1440×770 punti su Retina). Le immagini dimostrative approvate (`screen_rami.webp`,
`screen_remote.webp`) possono sostituire GIF o composizioni non più aggiornate, con
didascalia coerente.

Grafica (token di `site/src/styles/global.css`): fondo `#0e0e0c` con la foto della
rovina (`assets/dmg/rovina.png`) sciolta in caratteri color pietra, vignettatura e grana;
le catture hanno 96 px di margine, ombra sfocata e bordo di 1 px in pietra al 12%, come lo
screenshot del sito. PNG quantizzati con `pngquant --quality=75-95`: 400–550 KB. I banner
sono JPEG (circa 400 KB): in PNG la foto pesa il triplo.

La GIF: video a 8 fps scalato a 844 px, angoli arrotondati con `alphamerge`, sullo
stesso fondo (960 px di larghezza), `palettegen` a 256 colori e `paletteuse` con
dithering bayer: circa 2 MB. Un MP4 si vedrebbe meglio, ma GitHub lo
riproduce nel README solo come allegato `user-attachments`, che si carica dal browser
trascinandolo in una issue: `gh` non ha un comando per farlo.

## Regole

- Repo pubblico: solo il progetto demo. Nessun cliente, server, token, email o
  percorso aziendale; se un'immagine li mostra, va rifatta.
- Tema scuro (`titanium`), lingua inglese; a fine lavoro si rimettono le
  impostazioni dell'utente.
- Mai PowerShell; mai avviare `npm run tauri -- dev` o l'eseguibile.
- Nessun commit: i file restano nel working tree.

## Procedura su macOS

Permessi una tantum in Impostazioni di Sistema → Privacy e sicurezza, per
`omp-studio-app` (l'agente gira dentro Studio): **Registrazione schermo** e
**Accessibilità**. Registrazione schermo vale solo dopo il riavvio di Studio.

1. Progetto demo in `~/demo/omp-demo-app`: piccola app Svelte 5 + TS (lista task),
   due commit con autore `Demo <demo@example.com>`. Aprirlo da `+` → *Browse…*
   (nel pannello di sistema `⌘⇧G` e il percorso).
2. Far lavorare l'agente: un task in Main e due task in coda avviati con
   «New lane»; un prototipo da `+` → *New prototype*.
3. Comandi: `cliclick` (Homebrew) per mouse e tasti; per incollare testo
   `pbcopy` + `osascript -e 'tell application "System Events" to keystroke "v" using command down'`
   (`cliclick t:` e `kp:return` non arrivano sempre alla WebView). I menu a
   comparsa di Studio vogliono un clic lento: `m:`, pausa, `dd:`, 0,1 s, `du:`.
4. Cattura della sola finestra: id con Quartz
   (`CGWindowListCopyWindowInfo`, proprietario `omp-studio-app`, layer 0), poi
   `screencapture -x -o -l <id> file.png`.
5. Video: `ffmpeg -f avfoundation -framerate 30 -capture_cursor 1 -capture_mouse_clicks 1 -i "<schermo>:none"`
   (indice da `-list_devices true`), stop con `q` su stdin. Montaggio: `crop` sulla
   finestra, scala a 1440 px, tagli con `trim`/`concat`, `setpts=PTS/1.4`,
   `libx264 -crf 24 -movflags +faststart`.
