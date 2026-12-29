# Intelligenza locale

Fonte 2026-12-29, utente: «attivare l'intelligenza locale automatica o solo omp o solo locale, di farla vedere solo se mac solo se ha i criteri necessari», «anche il lavoro di classificazione intelligente e riscrittura del messaggio in chat». Proposta approvata: nomi delle corsie e prototipi, titoli dei task; non delegare la fusione semantica al modello locale.

| ID | Stato | Scenario |
|---|---|---|
| LOC-001 | Attivo | Su Mac compatibile scegliere Automatica, Solo omp o Solo locale. Scelta per macchina; sugli altri sistemi resta omp senza selettore. |
| LOC-002 | Attivo | Nomi e titoli: Automatica prova il dispositivo e ripiega sul percorso omp se necessario, Solo omp evita il modello locale, Solo locale non passa a omp nemmeno se il modello diventa indisponibile. |
| LOC-003 | Attivo | Classificare e riscrivere in chat secondo la stessa scelta, rispettando le impostazioni del composer, l'annullamento e i riferimenti. La scelta non sostituisce il modello dell'agente né il preparatore dei task. |

## Implementazione e verifiche del 2026-12-29

- LOC-001: implementato in Impostazioni → Processi in background. Solo omp iniziale. Prova WebKit del componente con disponibilità simulata, scelta e scomparsa su dispositivo non idoneo; anche `test/local-intelligence-settings.test.ts` (errore al salvataggio).
- LOC-002: implementato anche per i titoli delle sessioni generati dallo stesso processo. `local_intelligence_on_device` sul Mac M1, AFM 3 Core: «TOTP» per il login a due fattori, «Dashboard vendite» per il prototipo. Il titolo «Aggiorna coda» per un ripristino era generico. Non è verificata la qualità su larga scala.
- LOC-003: implementato. Nella stessa prova nativa, classificazione con il vincolo «Non cambiare il database» intatto e riscrittura del dettato con negazione conservata. `test/local-intelligence.test.ts`: mancata risposta locale, ripiego, annullamento e preparazione separata al confine IPC. Prove parziali: non verificati nell'app desktop completa né su una seconda macchina.
