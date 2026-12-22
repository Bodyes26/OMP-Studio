# Hermes → OMP Studio (adapter MCP locale)

Contratto completo: [AGENT-ACCESS.md](AGENT-ACCESS.md). I tool sono generici (`studio_*`): questo file mostra solo come collegarli a Hermes. **Non modifica il profilo Hermes abituale**: gli esempi usano un profilo di prova (`HERMES_HOME`).

## 1. Preparare Studio

1. Studio → Impostazioni → **Accesso agenti** → accendi «Consenti l'accesso agli agenti locali».
2. «Nuovo client»: nome (es. `Hermes`), permessi (`Leggere`, `Accodare`, `Avviare e interrompere`, `Mostrare anteprime` e, se deve aprire, creare o chiudere progetti, `Gestire progetti`), progetti: «Solo i progetti selezionati» oppure «Tutti i progetti Studio, anche futuri» (una sola abilitazione: i progetti nuovi o chiusi non chiedono altre spunte). Un client già esistente si allarga dalla stessa sezione, con una conferma, senza cambiare credenziale.
3. Copia il percorso del file credenziale mostrato (es. `~/Library/Application Support/sh.omp.studio/agent-access/clients/c-1234abcd5678.json`). Il file contiene il token: resta solo sul Mac, permessi 0600, non va incollato in chat né in configurazioni condivise.

Revoca: stessa sezione, «Revoca». Il client riceve `unauthenticated` dalla chiamata successiva.

### Progetti fuori dalla selezione (es. un repository mai aperto in Studio)

Con «Solo i progetti selezionati» Hermes vede e usa solo i progetti spuntati: un progetto che non c'è risponde `project_not_allowed`, e aprire, creare o chiudere risponde `forbidden`. Per lasciargli aprire da solo un progetto che Studio non conosce ancora servono **due** scelte di Maurizio, nella scheda del client in Studio → Impostazioni → **Accesso agenti**:

1. Progetti: **«Tutti i progetti Studio, anche futuri»** (Studio chiede conferma: «Consenti tutti i progetti»; credenziale e id del client restano gli stessi).
2. Permessi: spunta **«Gestire progetti (aprire, creare, chiudere)»**.

La radice dei progetti è quella di Impostazioni → Generale. Hermes trova sia le cartelle dirette (`folder: "nome"`) sia i repository Git dentro una cartella contenitore (`folder: "Flowe/flowe-os"`): `studio_search_projects {query: "flowe"}`, poi `studio_open_project {folder: "Flowe/flowe-os"}`. I worktree e i livelli più profondi restano fuori. Senza queste due scelte il percorso si ferma al rifiuto, senza effetti.

## 2. Configurazione `mcp_servers` (esempio)

L'adapter è un file Node senza dipendenze (Node 22+): `agent-mcp/studio-mcp.mjs` del repository di Studio (o una sua copia in un percorso stabile, es. `~/.local/share/omp-studio/studio-mcp.mjs`).

```yaml
mcp_servers:
  omp-studio:
    command: node
    args: ["/Users/maurizio/source/repos/OMP-Studio/agent-mcp/studio-mcp.mjs"]
    env:
      # Percorso del file, non il token: il token non passa da argomenti o log.
      OMP_STUDIO_MCP_CREDENTIAL: "/Users/maurizio/Library/Application Support/sh.omp.studio/agent-access/clients/c-1234abcd5678.json"
```

Prova su un profilo Hermes temporaneo, senza toccare `~/.hermes`:

```bash
export HERMES_HOME="$(mktemp -d)/hermes-test"
mkdir -p "$HERMES_HOME"
hermes mcp add omp-studio --command node \
  --args /Users/maurizio/source/repos/OMP-Studio/agent-mcp/studio-mcp.mjs \
  --env OMP_STUDIO_MCP_CREDENTIAL="<percorso del file credenziale>"
hermes mcp test omp-studio
```

## 3. Smoke test senza Hermes

```bash
export OMP_STUDIO_MCP_CREDENTIAL="<percorso del file credenziale>"
node agent-mcp/smoke.mjs                                    # handshake, tool, stato, progetti
node agent-mcp/smoke.mjs --project <projectId> \
  --enqueue "Crea un prototipo studio_preview di una card…" --key demo-001 --start
node agent-mcp/smoke.mjs --project <projectId> --job <jobId> --watch --present --snapshot /tmp/card.png
```

`smoke.mjs` avvia l'adapter su stdio come un client MCP vero e stampa la riga per riprendere (`--job … --cursor …`).

## 4. Contratto breve per Hermes (riprendere un lavoro e mostrare il risultato)

Da dare a Hermes come istruzione o skill:

```text
OMP Studio tools (MCP server "omp-studio"):
1. studio_list_projects (or studio_search_projects {query} for closed projects and project
   folders) → pick an explicit projectId. Never guess, never use "current project".
   A closed project or a folder must be opened first: studio_open_project {projectId} or
   {folder} (manage permission), passing the folder value exactly as returned (e.g.
   "my-app" or "Flowe/flowe-os"). It does not change what Maurizio sees in front.
   If the answer is project_not_allowed or forbidden, tell Maurizio which setting is missing
   (all-projects scope / "Gestire progetti") instead of working around it.
2. studio_enqueue_job {projectId, prompt, idempotencyKey} → save projectId, jobId, idempotencyKey.
   Use a NEW idempotencyKey for every job (a key is unique per client, across projects).
   On timeout or error with outcome "unknown", call it again with the SAME idempotencyKey.
3. studio_start_job {projectId, jobId}. Studio picks the main lane if it is free, otherwise a
   new worktree; report job.destination. If blocked (main_blocked: quota), tell the user why.
   Do not retry in a loop.
4. Monitor: studio_get_job {projectId, jobId, cursor} every 30-60 s, save the cursor. Tell the
   user about quotaAlert, about job.final with job.lastMessage, and if activity.lastProgressAt
   is old. After studio_unavailable retry later with the same jobId.
5. Questions: you are the user's only interface for work started here. When job.questions is not
   empty, ask the user in this chat, then studio_answer_question. Never choose for them.
   For a correction use studio_send_message in the same conversation.
6. If job.control.owner is "user", they took over in Studio: say so and stop acting on it.
   When they ask you to resume, studio_take_control. For work they started in Studio, read
   studio_list_conversations.
7. Result: for each preview with render "rendered", studio_get_preview_snapshot gives the PNG.
```

Un monitor esterno (cron, gateway di Hermes) può usare lo stesso schema senza tenere aperta alcuna chiamata: gli basta `projectId`, `jobId` e l'ultimo `cursor`.

## Cosa non fa

- Non sceglie al posto dell'utente: gira le domande e riporta le risposte (serve il permesso «Condurre le conversazioni»).
- Non lavora su un'altra macchina e non usa relay o porte di rete.
- Non restituisce browser live, diagrammi `studio_diagram` o anteprime dinamiche (`unsupported`).
- Non manda notifiche push: si interroga `studio_get_job`.
