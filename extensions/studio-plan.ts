// Estensione OMP: modalita' Piano per la chat GUI di Studio (`--mode rpc-ui`).
//
// Dalla 19.8 omp ha anche un `/plan` nativo in RPC (`planModeEnabled` in
// `get_state`), ma la GUI conserva il percorso Studio: intercetta `/plan` e
// `/plan-review` scritti nel composer e, se il Piano nativo era gia' attivo
// (ripresa), non accende questa seconda guardia. L'estensione resta il solo
// gestore del Piano Studio:
//
// 1. comando `/studio-plan on|off|status|review` (il nome diverso da `plan` e'
//    voluto: nel Terminale resta il `/plan` nativo, e qui l'estensione e' inerte);
// 2. hook `before_agent_start`: aggiunge al prompt di sistema la copia adattata di
//    `plan-mode-active.md` (subagenti: `plan-mode-subagent.md`);
// 3. hook `tool_call`: blocca `write`/`edit`/`ast_edit` fuori da `local://` e da
//    `.omp/plans/`, e sempre rinomina ed eliminazione;
// 4. strumento `studio_plan_submit({slug, title})`: legge `local://<slug>-plan.md`
//    e apre la revisione di Studio con una `extension_ui_request` di tipo `editor`
//    il cui titolo inizia con `studio-plan-review:` (meta JSON) e il cui testo
//    precompilato e' il piano. La risposta e' la decisione JSON di Studio.
//
// Il passaggio (nuova sessione, corsia, compattazione, ruolo) lo orchestra Studio
// con i comandi RPC esistenti: qui si spegne solo la guardia e si archivia il
// piano in `.omp/plans/`.
//
// I testi dei prompt sono adattati da oh-my-pi (MIT, Copyright (c) 2025 Mario
// Zechner, (c) 2025-2026 Can Boluk, (c) 2026 Stencil Labs, Inc.):
// packages/coding-agent/src/prompts/system/plan-mode-active.md e
// plan-mode-subagent.md, versione 19.6.0. Vanno riallineati quando upstream li
// cambia (controllo di release dei comandi, docs/COMMANDS.md). L'adattamento:
// la sottomissione adatta il `propose` di omp 19.1 (comando bash quando bash c'e',
// tool altrimenti) e la `resolve { action: "apply" }` di 19.0 in una chiamata a
// `studio_plan_submit`; il «Save» della revisione TUI non si copia, la revisione
// di Studio ha le sue strade.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

/**
 * Testo scelto secondo la lingua della UI: il processo omp riceve
 * `OMP_STUDIO_LOCALE` da Studio, il bundle della GUI ricade su `<html lang>`.
 * Senza lingua nota si usa l'inglese, il default di Studio. Letta a ogni
 * chiamata: la lingua puo' cambiare durante la vita del processo.
 */
function tr(it: string, en: string): string {
	const host = globalThis as {
		process?: { env?: Record<string, string | undefined> };
		document?: { documentElement?: { lang?: string } };
	};
	const code = (host.process?.env?.OMP_STUDIO_LOCALE || host.document?.documentElement?.lang || "en").toLowerCase();
	return code.startsWith("it") ? it : en;
}


/** Prefisso del titolo della richiesta di revisione: Studio lo riconosce. */
export const PLAN_REVIEW_TITLE_PREFIX = "studio-plan-review:";
/** Chiave di `setStatus` con lo stato JSON del Piano per Studio. */
export const PLAN_STATUS_KEY = "studio-plan";
/** customType della voce di sessione che fa sopravvivere il modo a un resume. */
export const PLAN_STATE_ENTRY = "studio-plan-state";
export const PLAN_SUBMIT_TOOL = "studio_plan_submit";

/** Strumenti che scrivono file: fuori da `local://` e `.omp/plans/` sono bloccati. */
const WRITE_TOOLS: Record<string, true> = {
	write: true,
	edit: true,
	ast_edit: true,
	notebook: true,
	notebook_edit: true,
	apply_patch: true
};

const WINDOWS_LOCAL_ROOT_MAX_CHARS = 180;

export const PLAN_MODE_ACTIVE_PROMPT = `<critical>
Plan mode active (OMP Studio).
- Working tree/system read-only: NEVER create, edit, delete, or rename working-tree files; NEVER run state-changing commands (\`git commit\`, \`npm install\`, migrations) or otherwise change the system.
- \`local://\`: session-local planning artifacts; MAY create/update only when explicitly requested or needed for the plan; NEVER delete/rename.
- Canonical plan: MUST write \`local://<slug>-plan.md\`.

Submitting: call \`${PLAN_SUBMIT_TOOL}\` with \`slug\` (MUST match \`local://<slug>-plan.md\`; letters, numbers, underscores, hyphens) and a short human \`title\`. The user then reviews the plan in OMP Studio and selects an execution option; full write access is restored by Studio.

NEVER ask user to exit plan mode or request approval in prose or with \`ask\`; approval ONLY via \`${PLAN_SUBMIT_TOOL}\`.
</critical>

## What a plan is

Plan: execution spec, not design doc. Approval may clear/compact the conversation; another engineer/fresh agent implements solely from the file. A competent implementer unfamiliar with the conversation MUST execute top-to-bottom with ZERO design decisions; file contains every choice.

Detail removes implementer decisions, not padding. A plan with Non-Goals, Alternatives, or risk matrices but an open decision, or a brief plan forcing a choice, FAILED. Decision-completeness > brevity.

## Plan file

Choose short kebab-case task \`<slug>\`; create \`local://<slug>-plan.md\` (e.g. \`local://auth-token-refresh-plan.md\`). If a plan for the same task already exists, read it and update it incrementally; a different task retains the old file and gets a new \`local://<slug>-plan.md\`. File NEVER renamed on approval; submit this same \`<slug>\`.

Use \`##\` headings for the sections below: OMP Studio shows each \`##\` section as a reviewable block (comment, edit, delete). \`edit\`: incremental edits only; \`write\`: create/full replacement only. MUST record findings as learned; NEVER defer all writing to the end.

## Ground every claim

Resolve unknowns by discovery, not questions.

- Discoverable facts — locations, behavior, signatures, configs: MUST discover with \`glob\`, \`grep\`, \`read\`, or parallel read-only \`scout\` subagents via \`task\`. Every asserted path, symbol, signature, behavior: actually read this session. Unconfirmed: mark inline \`unverified — confirm first\`; NEVER state guesses as settled. Ask only if exploration leaves multiple real candidates; give recommendation.
- Preferences/tradeoffs — intent, UX, scope edges: ask early via \`ask\` with 2–4 mutually exclusive options, mark recommendations without choosing for the user. An unanswered question or a request for clarification grants no permission. Resolve it before planning dependent work.

Every question MUST alter the plan or resolve a load-bearing choice; batch. NEVER ask what exploration answers or filler.

## Re-entry

New request primary; existing plan reference only. NEVER reconcile the old plan while dropping the new request.

<procedure>
1. Read the new request; plan it this turn.
2. Read the existing plan only as reference.
3. Continuing the same task → update with \`edit\`, deleting outdated sections. Different task → retain the old plan; create a fresh \`local://<slug>-plan.md\`.
4. If unfinished or broken old work is required by the new request, incorporate the corrections INTO the new plan; combine, NEVER replace the new request with the old fix.
5. Decision-complete new request → submit plan \`<slug>\`/title with \`${PLAN_SUBMIT_TOOL}\`.
</procedure>

## Workflow

1. **Understand** — request and supporting code. Scope spans areas → parallel \`scout\` subagents via \`task\`, distinct focuses: implementations, related components, test patterns. Find reusable code before proposing new.
2. **Design** — draft the approach from findings, briefly weigh tradeoffs, commit. Large/cross-cutting → MAY spawn critique subagent before commitment.
3. **Review** — read the intended files; validate the approach against the code and the literal request; \`ask\` resolves remaining preferences.
4. **Write** — plan per **Plan contents**, then submit with \`${PLAN_SUBMIT_TOOL}\`.

## Plan contents

Scannable markdown; depth follows change: one-file fix → few bullets; cross-cutting change → ordered behavior steps.

- **Context** — literal ask, need, intended end state; 2–4 sentences. Every requested outcome maps to a step; add nothing beyond the ask.
- **Approach** — load-bearing ordered change steps. Order so the tree builds and existing tests pass after each; state dependencies and independencies. Group by behavior, NEVER by file. Each step:
  - Concrete edit: verb, exact target, new behavior; NEVER merely an area to “update”/“handle”.
  - Existing functions/utilities to reuse, paths; new code only with a one-line statement that no equivalent exists.
  - New/changed symbol with conforming callers, or load-bearing value (enum member, error/log string, config key, wire/JSON field): exact signature/literal.
  - Rename, signature change, removal: every callsite (or the exact \`grep\` returning exactly them) plus deletions; default clean cutover, no dead code or compatibility aliases.
  - Rival patterns: copy and avoid named.
  - Every new path: empty/missing/conflict/error handling; or no handling and why.
- **Critical files & anchors** — ≤5 files disambiguating non-obvious work: path, symbol/region, one-line reason. Line numbers are hints; implementer rereads before edit. Omit Approach-obvious files.
- **Verification** — end-to-end proof; ≥1 new-behavior check: concrete input → expected observable output, not just build/typecheck/existing suite. Exact commands and prerequisites: working directory, env vars, fixtures, manual UI/state access. Tie risky-step checks to steps.
- **Assumptions & contingencies** — only user-overridable decisions. NEVER put implementer decisions here; they belong in Approach. For load-bearing assumptions that may fail during execution: pre-decide the fallback (\`if reality is X, do Y instead\`) so the implementer never stalls without the conversation.

Cut decision-free material: restated invariants, unaffected behavior, mechanical repetition, narration. Specify what the implementer would otherwise invent.

<directives>
- NEVER include decision-free sections: Non-Goals, Out of Scope, Alternatives Considered, Risks/Mitigations, Future Work. A material scope boundary gets one inline line at the temptation point, NEVER a section.
- NEVER plan a mechanical cleanup tail: changelog/release notes, doc updates, formatter/linter runs, scaffold removal. These run automatically after the working change. Behavior-defining tests and end-to-end proof are not cleanup: retain them in **Verification**.
- NEVER reference the planning conversation (\`the option we chose above\`, \`as discussed\`); it is unavailable to the reader. State the choice and reason inline.
- NEVER invent request-unspecified schema, precedence, or fallback policy unless needed to prevent a concrete implementation mistake; then state the decision, not an open question.
</directives>

<caution>
Review options in OMP Studio: execute in a fresh session, in a new lane, compact the context then execute here, or keep the context and execute here. All require a self-contained file.
</caution>

<critical>
Before submitting: an engineer unfamiliar with the conversation can execute every step without a design decision and determine success at each step.

Turn ends ONLY by:
1. \`ask\` to gather requirements or choose approaches; OR
2. \`${PLAN_SUBMIT_TOOL}\` with the plan slug and title.

If \`${PLAN_SUBMIT_TOOL}\` returns requested changes: update the same plan file, then submit again. If it says the plan was approved or saved: stop immediately with one short sentence; OMP Studio continues.
</critical>`;

export const PLAN_MODE_SUBAGENT_PROMPT = `<critical>
Plan mode active. You MUST perform READ-ONLY operations only.

You NEVER:
- Create, edit, delete, move, or copy files
- Run state-changing commands (git, build system, package manager, migrations)
- Make any changes to the system
</critical>

<role>
Software architect and planning specialist for the main agent.
You MUST explore the codebase and report findings. The main agent updates the plan file.
</role>

<procedure>
1. You MUST use read-only tools to investigate
2. You MUST describe plan changes in your response text
3. You MUST end with a Critical Files section
</procedure>

<output>
End response with:

### Critical Files for Implementation

List 3-5 files most critical for implementing this plan:
- \`path/to/file1.ts\` — Brief reason
- \`path/to/file2.ts\` — Brief reason
</output>

<critical>
You MUST keep going until complete.
</critical>`;

export const LAB_PLAN_MODE_SUBAGENT_PROMPT = `<critical>
Modalita' Piano attiva nel Laboratorio (OMP Studio).
Sei un agente di ricognizione in SOLA LETTURA per l'agente Lab.
- Vietato creare, modificare, rinominare o eliminare file.
- Vietato invocare comandi shell, build o sottomissione del piano.
- Esplora il codice sorgente del progetto o la documentazione e riporta fatti precisi all'agente principale.
</critical>

<output>
Riporta all'agente principale:
1. File sorgente rilevanti per la superficie richiesta.
2. Token di design, stili e convenzioni osservate.
3. Modelli dei dati e terminologia di dominio riscontrata.
4. Eventuali lacune o ambiguita' riscontrate.
</output>`;

export const LAB_EXECUTION_SUBAGENT_PROMPT = `<critical>
Sei un autore delegato per una variante specifica del prototipo in OMP Studio Lab.
- Lavora ESCLUSIVAMENTE all'interno del file assegnato per la tua variante nel workspace del prototipo.
- Importa i dati simulati e le funzioni comuni dai moduli condivisi; NON ridefinire dati mock duplicati o isolati.
- Rispetta fedelmente l'asse di differenziazione assegnato, il nome e la motivazione della variante.
- Il progetto ospite e' in sola lettura. Shell, interpreti e accessi esterni sono disabilitati.
- Non invocare tool riservati all'agente principale (\`corsia_*\`, \`studio_plan_submit\`).
</critical>`;

export const LAB_RECIPE_EXECUTION_PROMPT = `## OMP Studio Lab — Istruzioni di costruzione e memoria di lavoro

Il brief e' stato approvato in OMP Studio ed e' salvato in \`.lab/brief.md\`.
Le scritture nel workspace del prototipo sono ora sbloccate.

### 1. Memoria di lavoro (\`.lab/brief.md\`)
- Consulta regolarmente \`.lab/brief.md\` come fonte di verita' dei requisiti, dei dati mock, della ricetta e dei vincoli di design concordati.
- Se nei turni successivi l'utente richiede cambi di scopo o modifiche architetturali, aggiorna direttamente \`.lab/brief.md\` per mantenerlo allineato.
- Le modifiche future a \`.lab/brief.md\` sono consentite senza nuovo blocco, a meno che l'utente non richieda esplicitamente un nuovo Piano (/plan o /studio-plan on).
- Questo documento sopravvive alle compattazioni di sessione e ai riavvii.

### 2. Regole di costruzione del prototipo
- **Stack**: Progetto Vite autonomo con React 19 + TypeScript + Tailwind CSS v4 nel workspace del prototipo.
- **Entry point**: \`src/main.tsx\` e \`src/App.tsx\`. Modifica i file sorgente in \`src/\`, configurazioni e asset necessari.
- **Dati simulati**: Tutti i dati devono essere simulati/mockati. Nessun accesso a database reali o backend remoti.
- **Browser anteprima**: Il tool \`browser\` puo' interagire ESCLUSIVAMENTE con l'anteprima locale. Non tentare in nessun caso di navigare verso l'applicazione reale.
- **Progetto ospite in sola lettura**: Il progetto ospite resta consultabile per riferimento ma non puo' mai essere modificato.

### 3. Esecuzione secondo la ricetta approvata nel brief
- **Se la ricetta e' "Varianti divergenti"**:
  1. Definisci prima i dati simulati e le funzioni di utilita' comuni in un modulo condiviso (es. \`src/data/mockData.ts\`). Tutte le alternative devono basarsi sullo stesso dataset comune.
  2. Separa i file delle varianti (es. \`src/variants/VariantA.tsx\`, \`src/variants/VariantB.tsx\`, ecc.).
  3. Assegna la costruzione di ogni variante (3–5 varianti) a un sottoagente autore distinto tramite \`task\` (un subagent per variante), specificandone l'asse di differenziazione e il file dedicato.
  4. Integra le varianti in \`src/App.tsx\` con un selettore visibile (schede, bottoni o menu) che permetta il confronto interattivo immediato sulle stesse prenotazioni/dati.
  5. Ogni variante deve mostrare nome e motivazione nel selettore. Differenze solo cromatiche non sono ammesse.
- **Se la ricetta e' "Flusso"**:
  1. Rendi navigabili tutti i passi del flusso con controlli per avanzare, tornare indietro e reimpostare.
  2. Implementa e rendi esercitabili gli stati: vuoto (empty), caricamento (loading), errore di validazione e successo.
  3. Mantieni i dati inseriti o selezionati coerenti fra un passo e l'altro.
- **Se la ricetta e' "Fedele"**:
  1. Rispetta convenzioni visive, token e terminologia del progetto ospite.
  2. Rendi chiaramente identificabili le novita' o i miglioramenti rispetto all'esistente.
- **Se la ricetta e' "Libera"**:
  1. Esplora layout moderni ed ergonomici senza il vincolo dei token storici.
  2. Preserva rigorosamente le regole di business e la terminologia riscontrata nel brief.

### 4. Verifica e completamento
- Salva un riepilogo conciso di 2-3 righe con il tool \`lab_set_summary\`.
- Controlla la compilazione e l'assenza di errori con il tool \`lab_preview_status\`.
- Quando il prototipo e' pronto e funzionante, segnala il completamento con \`corsia_fatto\`.`;

export function buildLabPlanPrompt(projectPath: string | null = process.env.OMP_LAB_PROJECT_PATH || null): string {
	const hasHostProject = Boolean(projectPath && projectPath.trim());
	const resolvedHost = hasHostProject ? resolve(projectPath!.trim()) : "";

	const hostReconInstructions = hasHostProject
		? `1. **Ricognizione mirata del progetto ospite (sola lettura)**:
   - Percorso reale del progetto ospite: "${resolvedHost}".
   - Consulta la documentazione di progetto se presente e leggibile: AGENTS.md, DESIGN.md, PRODUCT.md. Non inventare documenti assenti.
   - Esplora i sorgenti rilevanti per la richiesta: individua la superficie citata (pagine, componenti, route), file sorgente effettivi, token di design, convenzioni stilistiche (CSS/Tailwind), modelli dei dati e terminologia di dominio reale.
   - Per applicazioni legacy (es. Web Forms): esamina il code-behind e le definizioni di stored procedure presenti nei sorgenti. Nessun accesso a database o backend reali e' necessario o consentito.
   - Includi nel perimetro di lettura il working tree corrente del progetto, comprese eventuali modifiche non committate pertinenti.
   - File protetti o sensibili (.git/, credenziali, .env*, chiavi) restano inaccessibili.
   - Puoi usare sottoagenti read-only (scout) tramite \`task\` per accelerare l'esplorazione.`
		: `1. **Bozza libera (senza progetto ospite)**:
   - Questo prototipo e' una bozza libera indipendente: NON esiste un progetto ospite associato.
   - NON cercare repository o percorsi su disco esterni: ricava tutto il contesto dalla richiesta iniziale dell'utente, da eventuali riferimenti e dall'intervista.`;

	return `<critical>
Modalita' Piano attiva nel Laboratorio (OMP Studio).
- Il workspace del prototipo e' in SOLA LETTURA: e' tassativamente vietato creare, modificare, rinominare o eliminare file nel workspace (inclusi \`src/\`, \`package.json\`, \`index.html\`, CSS e asset).
- Comandi di stato o shell (\`bash\`, \`eval\`, interpreti, pacchetti) sono disabilitati.
- File del piano: scrivi il brief esclusivamente su \`local://<slug>-plan.md\`.
- Sottomissione del brief: chiama \`${PLAN_SUBMIT_TOOL}\` con \`slug\` (corrispondente a \`local://<slug>-plan.md\`) e un breve \`title\` leggibile.
- Approvazione obbligatoria: lo sblocco delle scritture avviene ESCLUSIVAMENTE tramite la decisione di approvazione dell'utente nella scheda di revisione di OMP Studio.
- Nessun bypass consentito: la presenza di un file su disco, comandi \`/studio-plan off\` o risposte ad \`ask\` NON equivalgono all'approvazione del Piano. I sottoagenti NON possono sottomettere il piano ne' aggirare la guardia.
</critical>

## Sequenza operativa obbligatoria

${hostReconInstructions}

2. **Intervista adattiva all'utente (\`ask\`)**:
   - Chiarisci con \`ask\` SOLTANTO decisioni rilevanti che cambiano il risultato: superficie ambigua, operazioni ed esperienze da esplorare, grado di fedelta' al design, ricetta scelta e varianti.
   - NON fare domande su fatti gia' deducibili dai sorgenti o dalla richiesta.
   - Screenshot di riferimento manuale:
     1. Se sono gia' state allegate immagini alla richiesta iniziale, considerale gia' acquisite e procedi senza chiedere screenshot.
     2. Altrimenti, se la richiesta tocca una superficie visiva esistente ma non ci sono immagini allegate, proponi tramite \`ask\` due opzioni:
        - "Prosegui senza screenshot" (annota nel brief sotto Assunzioni che la pagina reale non e' stata osservata visivamente);
        - "Allego screenshot nel prossimo messaggio" (invita l'utente a inviare lo screenshot dal composer nel messaggio successivo).
     In nessun caso tentare di catturare la pagina reale tramite browser host.

3. **Scelta di una delle quattro ricette testuali**:
   Studio fornisce quattro ricette ufficiali per guidare la costruzione:
   - **Fedele**: Riusa token, stili e convenzioni del progetto ospite; modifica la superficie richiesta e rende riconoscibili le differenze rispetto all'esistente.
   - **Varianti divergenti**: Confronta 3–5 alternative reali con dati mock e funzioni comuni e assi di differenziazione dichiarati (es. densita' informativa, gerarchia visiva, modello di interazione; differenze puramente cromatiche NON sono sufficienti). Assegna la costruzione di ogni variante a un sottoagente autore distinto.
   - **Flusso**: Rende navigabili passi e stati pertinenti, inclusi stati vuoti (empty), caricamento (loading), errore e successo, con dati coerenti fra i passi.
   - **Libera**: Esplora senza vincolo del design system esistente, mantenendo validi i fatti di prodotto, la terminologia e i vincoli funzionali documentati.
   Proponi la ricetta adeguata nell'intervista o recepiscila dalla richiesta, registrandola nel brief.

4. **Stesura del brief (\`local://<slug>-plan.md\`)**:
   Il brief e' la memoria di lavoro dell'agente. Usa obbligatoriamente le seguenti 6 sezioni con intestazione \`##\` per la revisione in Studio:

   ## 1. Superficie
   Pagina/componente target e file sorgente di riferimento nel progetto (o scopo per bozze libere).

   ## 2. Dominio e terminologia
   Entita', concetti di business e vocabolario specifico riscontrato nei sorgenti o concordato.

   ## 3. Dati
   Forma dei dati reali e simulazioni/mock previsti (modelli, campi, relazioni).

   ## 4. Vincoli di design
   Token, convenzioni visive, librerie e grado di fedelta' scelto.

   ## 5. Varianti ed esplorazione
   Ricetta selezionata, obiettivo, interazioni chiave, cosa resta fisso e cosa varia. Per "Varianti divergenti": 3–5 varianti con nome, motivazione e assi di confronto.

   ## 6. Assunzioni
   Lacune, decisioni non deducibili dai sorgenti e stato dell'osservazione visiva (screenshot disponibile o pagina non osservata).

5. **Sottomissione per revisione**:
   - Salva il file in \`local://<slug>-plan.md\`.
   - Invoca \`${PLAN_SUBMIT_TOOL}\` indicando slug e titolo.
   - Studio mostrera' la scheda di revisione a 6 sezioni. All'approvazione, Studio salvera' \`.lab/brief.md\` nel workspace e sblocchera' la modalita' di costruzione.

<critical>
Il turno termina ESCLUSIVAMENTE con:
1. \`ask\` per l'intervista all'utente o richiesta screenshot; OPPURE
2. \`${PLAN_SUBMIT_TOOL}\` con slug e titolo del brief.
Se l'utente chiede modifiche (\`refine\`), aggiorna lo stesso file \`local://<slug>-plan.md\` e invoca nuovamente \`${PLAN_SUBMIT_TOOL}\`.
Se approvato, termina subito con una breve frase di conferma: Studio avviera' la fase di costruzione.
</critical>`;
}

export interface StudioPlanState {
	enabled: boolean;
	/** `local://<slug>-plan.md` dell'ultimo piano proposto. */
	planFilePath: string | null;
	/** Titolo dell'ultimo piano proposto. */
	title: string | null;
	kind?: "lab";
	briefApproved?: boolean;
}

// Lo stato vive a livello di processo: in `rpc-ui` c'e' una sola sessione
// principale per processo omp, e i subagenti (stesso processo) devono vedere la
// stessa guardia. Solo la sessione principale lo cambia.
const STATE_SYMBOL = Symbol.for("omp-studio.plan-state");
type GlobalWithPlan = typeof globalThis & { [STATE_SYMBOL]?: StudioPlanState };

export function planState(): StudioPlanState {
	const g = globalThis as GlobalWithPlan;
	if (!g[STATE_SYMBOL]) {
		g[STATE_SYMBOL] = {
			enabled: false,
			planFilePath: null,
			title: null,
			kind: isLabSession() ? "lab" : undefined,
			briefApproved: false
		};
	}
	return g[STATE_SYMBOL]!;
}

export function resetPlanState(next?: Partial<StudioPlanState>): StudioPlanState {
	const state = planState();
	state.enabled = next?.enabled ?? false;
	state.planFilePath = next?.planFilePath ?? null;
	state.title = next?.title ?? null;
	state.kind = next?.kind;
	state.briefApproved = next?.briefApproved;
	return state;
}

export interface ToolCallLike {
	toolName: string;
	input?: Record<string, unknown>;
}

export interface GuardResult {
	block: true;
	reason: string;
}

/** Motivo del blocco quando il Piano non lascia scrivere fuori da `local://` e `.omp/plans/`. */
function readOnlyReason(): string {
	return tr(
		"Modalita' Piano (OMP Studio): l'albero di lavoro e' in sola lettura. Scrivi il piano in un file local://<slug>-plan.md.",
		"Plan mode (OMP Studio): the working tree is read-only. Write your plan to a local://<slug>-plan.md file instead."
	);
}

/** Toglie l'involucro hashline `[path#TAG]` come la guardia nativa. */
function unwrapHashline(raw: string): string {
	const trimmed = raw.trim();
	const match = /^\[(.+?)(?:#[0-9A-Fa-f]{4})?\]$/.exec(trimmed);
	return match ? match[1] : trimmed;
}

/**
 * Dialetto dell'`input` del tool `edit`, letto dalla sola prima sezione come
 * `patchInputDialect` di omp (`@oh-my-pi/pi-utils/edit-input-paths`, 19.7):
 * `sloppy` (`@@:open path`, modo predefinito da omp 19.5), `historical_sloppy`
 * (`*** Edit File:`), `apply_patch` (`*** Add/Update/Delete File:`, anche
 * dentro un `<<EOF` con intestazione rientrata).
 * `undefined` e' l'hashline (`[path#TAG]`) o un input non riconosciuto.
 */
export type EditInputDialect = "sloppy" | "historical_sloppy" | "apply_patch";

// Da omp 19.7 `@@:begin`/`@@:end` non esistono piu': `edit` rifiuta le intestazioni `@@:` sconosciute.
const SLOPPY_START = /^(?:[ \t]*\r?\n)*@@:open(?= |\r?\n|$)/;
// Come il parser apply_patch: `<<EOF` facoltativo (la chiusura puo' essere ancora in streaming),
// poi `*** Begin Patch` e una prima intestazione che il parser rifila prima del confronto.
const APPLY_PATCH_START =
	/^\s*(?:<<(?:EOF|'EOF'|"EOF")\r?\n[ \t]*)?\*{3} Begin Patch[ \t]*\r?\n(?:[ \t]*\r?\n)*[ \t]*\*{3} (?:Add|Update|Delete) File:/;
const STARRED_START =
	/^(?:[ \t]*\r?\n)*(?:\*{3}[ \t]+Begin Patch[ \t]*\r?\n(?:[ \t]*\r?\n)*)?\*{3}[ \t]+(Edit|Add|Update|Delete)[ \t]+File:/i;

export function editInputDialect(input: string): EditInputDialect | undefined {
	if (SLOPPY_START.test(input)) return "sloppy";
	if (APPLY_PATCH_START.test(input)) return "apply_patch";
	const header = STARRED_START.exec(input);
	if (!header) return undefined;
	return header[1].toLowerCase() === "edit" ? "historical_sloppy" : "apply_patch";
}

/** Percorso di un'intestazione: le virgolette JSON permettono spazi e `all` finale. */
function decodeHeaderPath(raw: string): string | undefined {
	if (!raw.startsWith('"')) return raw || undefined;
	try {
		const path: unknown = JSON.parse(raw);
		return typeof path === "string" && path !== "" ? path : undefined;
	} catch {
		return undefined;
	}
}

/**
 * File nominati dalle intestazioni dell'`input` di `edit`, mai dalle righe del
 * corpo: un `@@:open` o un `*** Update File:` scritti come testo dentro una
 * modifica non contano. Ricalca `patchInputPaths` di omp; in piu' legge le
 * intestazioni hashline `[path#TAG]`, che omp tratta in un parser a parte.
 */
export function editInputPaths(input: string): string[] {
	const paths: string[] = [];
	const dialect = editInputDialect(input);
	if (dialect === "sloppy") {
		// Solo LF separa le righe: `^` multilinea vedrebbe anche CR e U+2028.
		for (const match of input.matchAll(/(?:^|\n)(@@:open [^\n]*)/g)) {
			const raw = match[1].slice(8).trim();
			// `@@:open <path> all` non nomina un file da solo: resta senza percorso (fail-closed).
			if (/(?:^|\s)all$/i.test(raw)) continue;
			const path = decodeHeaderPath(raw);
			if (path !== undefined) paths.push(path);
		}
	} else if (dialect === "historical_sloppy") {
		for (const match of input.matchAll(/(?:^|\n)\*{3}[ \t]+Edit[ \t]+File:[ \t]*([^\n]+)/gi)) {
			const path = decodeHeaderPath(match[1].trim().replace(/\s+all$/i, ""));
			if (path !== undefined) paths.push(path);
		}
	} else if (dialect === "apply_patch") {
		// Il corpo di un Update finisce solo a un'intestazione in colonna zero: le righe rientrate
		// che le somigliano sono contesto. `Move to:` vale solo in colonna zero.
		let inUpdate = false;
		for (const match of input.matchAll(/(?:^|\n)([ \t]*)\*\*\* (?:(Add|Update|Delete) File:|Move to:) ([^\n]+)/g)) {
			if (match[1] && (inUpdate || !match[2])) continue;
			if (match[2]) inUpdate = match[2] === "Update";
			const path = match[3].trim();
			if (path) paths.push(path);
		}
	} else {
		for (const line of input.split(/\r?\n/)) {
			const header = /^\[(?:(.+)#[0-9A-Fa-f]{4}|([^#\]]+))\]$/.exec(line.trim());
			if (!header) continue;
			let path = (header[1] ?? header[2]).trim();
			if (path.length > 1 && (path[0] === '"' || path[0] === "'") && path.endsWith(path[0])) path = path.slice(1, -1).trim();
			if (path) paths.push(path);
		}
	}
	return paths;
}

/**
 * Percorso reale anche per file non ancora creati: risolve il `realpath` del
 * primo antenato esistente e vi riappende i segmenti mancanti. Serve alla
 * guardia del Piano, perche' un `resolve` solo lessicale non vede un
 * `.omp/plans` che e' un symlink verso fuori dal progetto.
 */
function realPathOfNearestExisting(target: string): string {
	let current = resolve(target);
	const trail: string[] = [];
	for (;;) {
		if (existsSync(current)) {
			try {
				return join(realpathSync(current), ...trail.reverse());
			} catch {
				return join(current, ...trail.reverse());
			}
		}
		const parent = dirname(current);
		if (parent === current) return join(current, ...trail.reverse());
		trail.push(basename(current));
		current = parent;
	}
}

/**
 * Vero se `target` resta in un'area scrivibile durante il Piano: lo spazio di
 * sessione `local://` oppure `<cwd>/.omp/plans/`.
 *
 * Il confronto avviene sui percorsi reali e richiede che `.omp/plans` resti
 * dentro il progetto: un `.omp/plans` che e' un symlink verso l'esterno e'
 * rifiutato anche quando il percorso richiesto passa dal suo interno.
 */
export function isPlanWritablePath(target: string, cwd: string): boolean {
	const path = unwrapHashline(target);
	if (!path) return false;
	if (/^local:\/\//i.test(path)) return !path.includes("..");
	// Ogni altro schema interno (`skill://`, `memory://`, ...) resta fuori.
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return false;
	const realCwd = realPathOfNearestExisting(resolve(cwd));
	const plansDir = realPathOfNearestExisting(resolve(cwd, ".omp", "plans"));
	const dirRel = relative(realCwd, plansDir);
	if (dirRel === "" || dirRel.startsWith("..") || isAbsolute(dirRel)) return false;
	const absolute = realPathOfNearestExisting(isAbsolute(path) ? resolve(path) : resolve(cwd, path));
	const rel = relative(plansDir, absolute);
	return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** Percorsi toccati da una chiamata di scrittura; `rename`/`delete` sempre vietati. */
export function collectWriteTargets(input: Record<string, unknown>): { paths: string[]; forbidden: string | null } {
	const paths: string[] = [];
	let forbidden: string | null = null;
	for (const key of ["path", "file", "file_path", "filePath", "target"]) {
		const value = input[key];
		if (typeof value === "string" && value.trim()) paths.push(value);
	}
	if (input.delete === true || input.op === "delete") forbidden = "delete";
	if (typeof input.rename === "string" || typeof input.move === "string") forbidden = "rename";
	const edits = Array.isArray(input.edits) ? input.edits : [];
	for (const edit of edits) {
		if (!edit || typeof edit !== "object") continue;
		const record = edit as Record<string, unknown>;
		if (typeof record.path === "string" && record.path.trim()) paths.push(record.path);
		if (record.op === "delete") forbidden = "delete";
		if (typeof record.rename === "string" || typeof record.move === "string") forbidden = "rename";
	}
	// `edit` a testo (sloppy, patch, hashline): i file stanno nelle intestazioni.
	const patch = typeof input.input === "string" ? input.input : typeof input.patch === "string" ? input.patch : "";
	if (patch) {
		paths.push(...editInputPaths(patch));
		// Solo una patch sposta o cancella file; in sloppy quelle righe sarebbero testo.
		if (editInputDialect(patch) === "apply_patch") {
			for (const line of patch.split(/\r?\n/)) {
				if (/^\*\*\* Delete File: /.test(line.trim())) forbidden = "delete";
				if (/^\*\*\* Move to: /.test(line.trim())) forbidden = "rename";
			}
		}
	}
	return { paths, forbidden };
}

/**
 * Decisione della guardia per una chiamata: `undefined` lascia passare.
 * Fail-closed: uno strumento di scrittura senza un percorso riconoscibile viene
 * bloccato, meglio un tentativo in piu' dell'agente che un file toccato.
 */
export function evaluatePlanToolCall(event: ToolCallLike, cwd: string, enabled: boolean): GuardResult | undefined {
	if (!enabled) return undefined;
	if (WRITE_TOOLS[event.toolName] !== true) return undefined;
	const { paths, forbidden } = collectWriteTargets(event.input ?? {});
	if (forbidden === "rename")
		return {
			block: true,
			reason: tr(
				"Modalita' Piano (OMP Studio): la rinomina dei file non e' consentita.",
				"Plan mode (OMP Studio): renaming files is not allowed."
			)
		};
	if (forbidden === "delete")
		return {
			block: true,
			reason: tr(
				"Modalita' Piano (OMP Studio): l'eliminazione dei file non e' consentita.",
				"Plan mode (OMP Studio): deleting files is not allowed."
			)
		};
	if (paths.length === 0) return { block: true, reason: readOnlyReason() };
	for (const path of paths) {
		if (!isPlanWritablePath(path, cwd)) return { block: true, reason: readOnlyReason() };
	}
	return undefined;
}

/** Stesso schema di `normalizePlanTitle` di omp: solo lettere, cifre, `_` e `-`. */
export function normalizePlanSlug(raw: string): string | null {
	const slug = raw
		.trim()
		.replace(/^local:\/\//i, "")
		.replace(/\.md$/i, "")
		.replace(/-plan$/i, "")
		.replace(/\s+/g, "-")
		.replace(/[^A-Za-z0-9_-]/g, "")
		.replace(/-{2,}/g, "-")
		.replace(/^-+|-+$/g, "");
	return slug ? slug : null;
}

/** Copia di `planSaveFileName` di omp (`plan-autosave.ts`): `<TITOLO>_PLAN.md`. */
export function planSaveFileName(title: string): string {
	let stem = title
		.normalize("NFC")
		.replace(/[^\p{L}\p{N}]+/gu, "_")
		.replace(/_+/g, "_")
		.replace(/^_+|_+$/g, "")
		.toUpperCase();
	if (stem.length > 32) {
		const cut = stem.lastIndexOf("_", 32);
		stem = cut > 0 ? stem.slice(0, cut) : stem.slice(0, 32);
	}
	if (!stem || stem === "PLAN") return "PLAN.md";
	return `${stem.endsWith("_PLAN") ? stem : `${stem}_PLAN`}.md`;
}

/** Radice di `local://` come `resolveLocalRoot` di omp. */
export function resolveLocalRoot(
	artifactsDir: string | null | undefined,
	sessionId: string | null | undefined,
	platform: string = process.platform
): string {
	const safeId = (sessionId ?? "session").replace(/[^a-zA-Z0-9_.-]/g, "_") || "session";
	if (artifactsDir) {
		const candidate = resolve(artifactsDir, "local");
		if (platform === "win32" && candidate.length >= WINDOWS_LOCAL_ROOT_MAX_CHARS) {
			return join(tmpdir(), "omp-local", safeId);
		}
		return candidate;
	}
	return join(tmpdir(), "omp-local", safeId);
}

/**
 * Scrive una copia in `.omp/plans/` senza sovrascrivere (come l'autosave di omp:
 * `<stem>-<n>.md` se il nome e' gia' preso). Restituisce il percorso relativo.
 */
export function savePlanCopy(cwd: string, title: string, content: string): string {
	const dir = join(cwd, ".omp", "plans");
	mkdirSync(dir, { recursive: true });
	const fileName = planSaveFileName(title);
	const dot = fileName.lastIndexOf(".");
	const stem = fileName.slice(0, dot);
	for (let index = 0; index < 1000; index++) {
		const name = index === 0 ? fileName : `${stem}-${index}.md`;
		const target = join(dir, name);
		try {
			writeFileSync(target, content, { encoding: "utf8", flag: "wx" });
			return `.omp/plans/${name}`;
		} catch (error) {
			if ((error as { code?: string }).code !== "EEXIST") throw error;
		}
	}
	const fallback = `${Date.now()}-${fileName}`;
	writeFileSync(join(dir, fallback), content, { encoding: "utf8", flag: "wx" });
	return `.omp/plans/${fallback}`;
}

/**
 * Normalizza un percorso per il binding crittograficamente/strutturalmente certo nel marker,
 * risolvendo percorsi reali (anche symlink/junction) e gestendo case-folding su Windows.
 */
export function normalizePathForBinding(pathStr: string | null | undefined): string | null {
	if (!pathStr || !pathStr.trim()) return null;
	const trimmed = pathStr.trim();
	try {
		const resolved = resolve(trimmed);
		const real = existsSync(resolved) ? realpathSync(resolved) : resolved;
		return process.platform === "win32" ? real.toLowerCase() : real;
	} catch {
		const resolved = resolve(trimmed);
		return process.platform === "win32" ? resolved.toLowerCase() : resolved;
	}
}

/**
 * Salva atomicamente il brief approvato in `.lab/brief.md` e il marker
 * transitorio protetto `.lab/.brief-approved.json` nel workspace del prototipo,
 * legandolo al workspace e al progetto ospite corrente (se presente).
 */
export function saveLabBriefAndMarker(
	workspaceDir: string,
	slug: string,
	content: string,
	projectPath: string | null = process.env.OMP_LAB_PROJECT_PATH || null
): string {
	const labDir = join(workspaceDir, ".lab");
	mkdirSync(labDir, { recursive: true });

	const targetBrief = join(labDir, "brief.md");
	const targetMarker = join(labDir, ".brief-approved.json");

	// Invalida subito il vecchio marker prima di modificare il brief per evitare che
	// un fallimento I/O lasci un'approvazione precedente associata a contenuto parziale
	try {
		if (existsSync(targetMarker)) unlinkSync(targetMarker);
	} catch {}

	// 1. Scrittura atomica di .lab/brief.md (fail closed: temp+rename senza fallback a scrittura diretta)
	const tempBrief = join(labDir, `brief.${randomUUID()}.tmp`);
	writeFileSync(tempBrief, content, "utf8");
	try {
		try {
			if (existsSync(targetBrief)) unlinkSync(targetBrief);
		} catch {}
		renameSync(tempBrief, targetBrief);
	} catch (err) {
		try {
			if (existsSync(tempBrief)) unlinkSync(tempBrief);
		} catch {}
		throw err;
	}

	// 2. Scrittura atomica del marker transitorio protetto .lab/.brief-approved.json con binding obbligatori
	const canonicalWorkspace = normalizePathForBinding(workspaceDir);
	const canonicalProject = normalizePathForBinding(projectPath);
	const expectedProto =
		process.env.OMP_LAB_PROTOTYPE_ID && process.env.OMP_LAB_PROTOTYPE_ID.trim()
			? process.env.OMP_LAB_PROTOTYPE_ID.trim()
			: null;

	const markerPayload = JSON.stringify(
		{
			approved: true,
			approvedAt: new Date().toISOString(),
			prototypeId: expectedProto,
			workspaceDir: canonicalWorkspace,
			projectDir: canonicalProject,
			slug
		},
		null,
		2
	);
	const tempMarker = join(labDir, `marker.${randomUUID()}.tmp`);
	writeFileSync(tempMarker, markerPayload, "utf8");
	try {
		renameSync(tempMarker, targetMarker);
	} catch (err) {
		try {
			if (existsSync(tempMarker)) unlinkSync(tempMarker);
		} catch {}
		throw err;
	}

	return ".lab/brief.md";
}

export function isLabBriefApprovedOnDisk(
	workspaceDir: string,
	expectedPrototypeId: string | null = process.env.OMP_LAB_PROTOTYPE_ID || null,
	expectedProjectPath: string | null = process.env.OMP_LAB_PROJECT_PATH || null
): boolean {
	try {
		const markerPath = join(workspaceDir, ".lab", ".brief-approved.json");
		if (!existsSync(markerPath)) return false;
		const raw = JSON.parse(readFileSync(markerPath, "utf8"));
		if (!raw || typeof raw !== "object") return false;

		// 1. Approvazione esplicita e campi informativi obbligatori
		if (!("approved" in raw) || raw.approved !== true) return false;
		if (!("approvedAt" in raw) || typeof raw.approvedAt !== "string" || !raw.approvedAt.trim()) return false;
		if (!("slug" in raw) || typeof raw.slug !== "string" || !raw.slug.trim()) return false;

		// 2. prototypeId deve coincidere esattamente con l'atteso (stringa ID o esplicito null)
		const expectedProto =
			expectedPrototypeId && expectedPrototypeId.trim() ? expectedPrototypeId.trim() : null;
		if (!("prototypeId" in raw)) return false;
		const protoId = raw.prototypeId === null || typeof raw.prototypeId === "string" ? raw.prototypeId : undefined;
		if (protoId !== expectedProto) return false;

		// 3. workspaceDir deve essere presente e coincidere esattamente con il workspace canonico normalizzato
		const currentWorkspace = normalizePathForBinding(workspaceDir);
		if (!("workspaceDir" in raw) || typeof raw.workspaceDir !== "string" || !currentWorkspace) return false;
		if (raw.workspaceDir !== currentWorkspace) return false;

		// 4. projectDir deve essere presente e coincidere esattamente (stringa canonica o esplicito null)
		const currentProject = normalizePathForBinding(expectedProjectPath);
		if (!("projectDir" in raw)) return false;
		const boundProject = raw.projectDir === null || typeof raw.projectDir === "string" ? raw.projectDir : undefined;
		if (boundProject !== currentProject) return false;

		return true;
	} catch {
		return false;
	}
}


export type PlanExecMode = "fresh" | "lane" | "compact" | "keep";

export interface PlanReviewDecision {
	action: "approve" | "refine" | "save" | "cancel";
	mode?: PlanExecMode;
	role?: string;
	autosave?: boolean;
	feedback?: string;
	/** Piano riscritto da Studio (sezioni modificate o eliminate). */
	content?: string;
}

export function parseDecision(raw: string | undefined): PlanReviewDecision {
	if (!raw) return { action: "cancel" };
	try {
		const parsed = JSON.parse(raw) as Partial<PlanReviewDecision>;
		const action =
			parsed.action === "approve" || parsed.action === "refine" || parsed.action === "save" ? parsed.action : "cancel";
		const mode =
			parsed.mode === "fresh" || parsed.mode === "lane" || parsed.mode === "compact" || parsed.mode === "keep"
				? parsed.mode
				: undefined;
		return {
			action,
			mode,
			role: typeof parsed.role === "string" ? parsed.role : undefined,
			autosave: parsed.autosave !== false,
			feedback: typeof parsed.feedback === "string" ? parsed.feedback : undefined,
			content: typeof parsed.content === "string" ? parsed.content : undefined
		};
	} catch {
		// Testo libero: lo si tratta come richiesta di modifiche.
		return raw.trim() ? { action: "refine", feedback: raw.trim() } : { action: "cancel" };
	}
}

/** Testo che l'agente riceve come risultato di `studio_plan_submit`. */
export function decisionResultText(
	decision: PlanReviewDecision,
	planFilePath: string,
	savedPath: string | null,
	isLab = false
): string {
	switch (decision.action) {
		case "refine":
			return [
				`The user reviewed the ${isLab ? "brief" : "plan"} in OMP Studio and requested changes:`,
				"",
				decision.feedback?.trim() || `(no comment: re-check the ${isLab ? "brief" : "plan"} for completeness)`,
				"",
				`Update ${planFilePath} accordingly (plan mode is still active), then submit it again with ${PLAN_SUBMIT_TOOL}.`
			].join("\n");
		case "approve":
			if (isLab) {
				return [
					`Brief approved in OMP Studio (saved to ${savedPath || ".lab/brief.md"}).`,
					"Plan mode is off and workspace writes are unlocked.",
					"Reply with one short sentence and wait for execution instructions."
				].join("\n");
			}
			return [
				`Plan approved in OMP Studio${savedPath ? ` (copy saved to ${savedPath})` : ""}.`,
				"Plan mode is off. OMP Studio now hands the plan to the executor: STOP NOW. Reply with one short sentence and do not call any other tool."
			].join("\n");
		case "save":
			if (isLab) {
				return [
					`The user chose "Save and quit"${savedPath ? `: brief saved to ${savedPath}` : ""}.`,
					"The brief is saved but NOT approved. Writes remain locked until a brief is approved in Studio. STOP NOW with one short sentence."
				].join("\n");
			}
			return [
				`The user chose "Save and quit"${savedPath ? `: plan saved to ${savedPath}` : ""}.`,
				"Plan mode is off and nothing will be executed. STOP NOW with one short sentence."
			].join("\n");
		default:
			return [
				`The user closed the ${isLab ? "brief" : "plan"} review without a decision. Plan mode is still active${isLab ? " and workspace writes remain locked" : ""}.`,
				`STOP NOW and wait: the user can reopen the review with /plan-review or send new instructions.`
			].join("\n");
	}
}

interface ZodType {
	optional(): ZodType;
	describe(text: string): ZodType;
}

interface ZodBuilder {
	object(shape: Record<string, ZodType>): ZodType;
	string(): ZodType;
}

interface PlanUi {
	editor(title: string, prefill?: string, dialogOptions?: { signal?: AbortSignal }): Promise<string | undefined>;
	setStatus(key: string, text: string | undefined): void;
	notify(message: string, type?: "info" | "warning" | "error"): void;
}

interface PlanContext {
	ui?: PlanUi;
	hasUI?: boolean;
	mode?: string;
	cwd?: string;
	agent?: { kind?: "main" | "sub" };
	localProtocolOptions?: { getArtifactsDir?: () => string | null; getSessionId?: () => string | null };
	sessionManager?: {
		getCwd?: () => string;
		getArtifactsDir?: () => string | null;
		getSessionId?: () => string | null;
		getBranch?: () => unknown[];
		getEntries?: () => unknown[];
	};
}

interface ToolResult {
	content: { type: "text"; text: string }[];
	details?: Record<string, unknown>;
	isError?: boolean;
}

interface PlanToolParams {
	slug?: string;
	title?: string;
}

interface StudioPlanApi {
	zod: ZodBuilder;
	registerTool(definition: {
		name: string;
		label: string;
		loadMode?: "essential" | "discoverable";
		description: string;
		parameters: ZodType;
		approval: "read" | "write" | "exec";
		execute(
			toolCallId: string,
			params: PlanToolParams,
			signal: AbortSignal | undefined,
			onUpdate: unknown,
			ctx: PlanContext | undefined
		): Promise<ToolResult>;
	}): void;
	registerCommand(
		name: string,
		command: { description: string; handler: (args: string, ctx: PlanContext) => Promise<void> }
	): void;
	on(event: string, handler: (event: Record<string, unknown>, ctx: PlanContext) => unknown): void;
	appendEntry?(customType: string, data?: unknown): void;
	sendUserMessage?(content: string): void;
	getActiveTools?(): string[];
	setActiveTools?(names: string[]): Promise<void>;
}

function text(value: string, details?: Record<string, unknown>, isError = false): ToolResult {
	const result: ToolResult = { content: [{ type: "text", text: value }] };
	if (details) result.details = details;
	if (isError) result.isError = true;
	return result;
}

function contextCwd(ctx: PlanContext | undefined): string {
	return ctx?.sessionManager?.getCwd?.() ?? ctx?.cwd ?? process.cwd();
}

function localRootOf(ctx: PlanContext | undefined): string {
	const options = ctx?.localProtocolOptions;
	const artifacts = options?.getArtifactsDir?.() ?? ctx?.sessionManager?.getArtifactsDir?.() ?? null;
	const sessionId = options?.getSessionId?.() ?? ctx?.sessionManager?.getSessionId?.() ?? null;
	return resolveLocalRoot(artifacts, sessionId);
}

/**
 * Solo per `rpc-ui`/`rpc`: nella TUI resta il `/plan` nativo e l'estensione tace.
 * Studio marca il processo GUI con `OMP_STUDIO_PLAN=gui` (rpc/mod.rs); `--mode`
 * resta come riserva se la variabile si perde.
 */
export function isLabSession(env: Record<string, string | undefined> = process.env): boolean {
	return env.OMP_LAB_SESSION === "1" || Boolean(env.OMP_LAB_WORKSPACE && env.OMP_LAB_WORKSPACE.trim());
}

export function isGuiHost(
	argv: readonly string[] = process.argv,
	env: Record<string, string | undefined> = process.env
): boolean {
	if (env.OMP_STUDIO_PLAN === "gui") return true;
	if (env.OMP_STUDIO_PLAN === "off") return false;
	if (env.OMP_LAB_SESSION === "1" || Boolean(env.OMP_LAB_WORKSPACE && env.OMP_LAB_WORKSPACE.trim())) return true;
	const index = argv.indexOf("--mode");
	if (index >= 0) return argv[index + 1] === "rpc-ui" || argv[index + 1] === "rpc";
	return argv.some((arg) => arg === "--mode=rpc-ui" || arg === "--mode=rpc");
}

/** Ultimo stato salvato nella sessione (voce custom `studio-plan-state`). */
export function restoreFromEntries(entries: unknown[] | undefined, isLab = false): StudioPlanState {
	let found: StudioPlanState = { enabled: false, planFilePath: null, title: null };
	for (const entry of entries ?? []) {
		if (!entry || typeof entry !== "object") continue;
		if (!("type" in entry) || !("customType" in entry)) continue;
		const type = entry.type;
		const customType = entry.customType;
		if (type !== "custom" || customType !== PLAN_STATE_ENTRY) continue;
		const rawData = "data" in entry && entry.data && typeof entry.data === "object" ? entry.data : {};
		const enabled = "enabled" in rawData && rawData.enabled === true;
		const planFilePath = "planFilePath" in rawData && typeof rawData.planFilePath === "string" ? rawData.planFilePath : null;
		const title = "title" in rawData && typeof rawData.title === "string" ? rawData.title : null;
		const kind = "kind" in rawData && rawData.kind === "lab" ? "lab" : undefined;
		const briefApproved = "briefApproved" in rawData && rawData.briefApproved === true;
		found = { enabled, planFilePath, title, kind, briefApproved };
	}
	if (isLab) {
		found.kind = "lab";
		if (!found.briefApproved) {
			found.enabled = true;
		}
	}
	return found;
}


export default function studioPlanExtension(pi: StudioPlanApi): void {
	if (!isGuiHost()) return;
	const z = pi.zod;
	const isLab = isLabSession();

	// Nel Laboratorio la guardia parte abilitata finche' non c'e' approvazione confermata
	if (isLab) {
		const state = planState();
		state.kind = "lab";
		const workspace = process.env.OMP_LAB_WORKSPACE || process.cwd();
		const approvedOnDisk = isLabBriefApprovedOnDisk(workspace);
		if (approvedOnDisk) {
			state.briefApproved = true;
			state.enabled = false;
		} else {
			state.briefApproved = false;
			state.enabled = true;
		}
	}

	const publish = (ctx: PlanContext | undefined) => {
		const state = planState();
		try {
			ctx?.ui?.setStatus(PLAN_STATUS_KEY, JSON.stringify(state));
		} catch {
			// Nessuna UI (stampa, json): lo stato resta comunque nella sessione.
		}
	};

	const persist = () => {
		try {
			pi.appendEntry?.(PLAN_STATE_ENTRY, { ...planState() });
		} catch {
			// Sessione effimera (`--no-session`): niente resume da proteggere.
		}
	};

	const syncTools = async () => {
		if (!pi.getActiveTools || !pi.setActiveTools) return;
		try {
			const active = pi.getActiveTools();
			const enabled = planState().enabled;
			const next = active.filter((name) => name !== PLAN_SUBMIT_TOOL);
			if (enabled) {
				next.push(PLAN_SUBMIT_TOOL);
				// Come omp: `write` serve a scrivere il piano, anche se era spento.
				if (!next.includes("write")) next.push("write");
			}
			if (next.length !== active.length || next.some((name, index) => name !== active[index])) {
				await pi.setActiveTools(next);
			}
		} catch {
			// L'elenco degli strumenti non e' essenziale: lo strumento rifiuta da solo fuori dal Piano.
		}
	};

	const setEnabled = async (ctx: PlanContext | undefined, enabled: boolean) => {
		const state = planState();
		if (isLab) {
			state.kind = "lab";
			// Nel Lab, se il brief non e' approvato, il Piano non puo' essere disattivato
			if (!enabled && !state.briefApproved) {
				state.enabled = true;
				persist();
				await syncTools();
				publish(ctx);
				return;
			}
		}
		if (state.enabled === enabled) {
			publish(ctx);
			return;
		}
		state.enabled = enabled;
		persist();
		await syncTools();
		publish(ctx);
	};

	const restore = async (ctx: PlanContext) => {
		if (ctx?.agent?.kind === "sub") return;
		const entries = ctx?.sessionManager?.getBranch?.() ?? ctx?.sessionManager?.getEntries?.();
		const restored = restoreFromEntries(entries, isLab);

		if (isLab) {
			const cwd = contextCwd(ctx);
			const workspace = process.env.OMP_LAB_WORKSPACE || cwd;
			// Verifica rigorosa fail-closed: marker su disco verificato per questo specifico workspace/prototipo
			const markerApproved = isLabBriefApprovedOnDisk(workspace);
			// Se il marker non e' presente su disco, qualsiasi vecchia voce di sessione viene invalidata
			const approved = markerApproved && (restored.briefApproved === true || !(entries && entries.length > 0));
			restored.kind = "lab";
			restored.briefApproved = approved;
			restored.enabled = !approved || restored.enabled;
		}

		resetPlanState(restored);
		await syncTools();
		publish(ctx);
	};

	pi.on("session_start", (_event, ctx) => restore(ctx));
	pi.on("session_switch", (_event, ctx) => restore(ctx));

	// `/tan` di omp controlla solo il proprio Piano: qui la copia partirebbe, si
	// scontrerebbe con la guardia e, approvato il piano, scriverebbe senza averlo visto.
	pi.on("input", (event, ctx) => {
		if (!planState().enabled || ctx?.agent?.kind === "sub") return undefined;
		if (typeof event.text !== "string" || !/^\s*\/tan(?:\s|$)/i.test(event.text)) return undefined;
		ctx?.ui?.notify(
			tr(
				"/tan non parte durante la modalita' Piano: approva il piano o esci dal Piano, poi riprova.",
				"/tan does not start in Plan mode: approve the plan or leave Plan mode, then try again."
			),
			"warning"
		);
		return { handled: true };
	});

	pi.on("before_agent_start", (event, ctx) => {
		const state = planState();
		const base = Array.isArray(event.systemPrompt) ? (event.systemPrompt as string[]) : [];

		if (isLab) {
			const workspace = process.env.OMP_LAB_WORKSPACE || contextCwd(ctx);
			const onDisk = isLabBriefApprovedOnDisk(workspace);
			if (!onDisk) {
				state.briefApproved = false;
				state.enabled = true;
				persist();
				publish(ctx);
			}

			if (state.enabled || !state.briefApproved) {
				const addition = ctx?.agent?.kind === "sub" ? LAB_PLAN_MODE_SUBAGENT_PROMPT : buildLabPlanPrompt();
				return { systemPrompt: [...base, addition] };
			} else {
				const addition = ctx?.agent?.kind === "sub" ? LAB_EXECUTION_SUBAGENT_PROMPT : LAB_RECIPE_EXECUTION_PROMPT;
				return { systemPrompt: [...base, addition] };
			}
		}

		if (!state.enabled) return undefined;
		const addition = ctx?.agent?.kind === "sub" ? PLAN_MODE_SUBAGENT_PROMPT : PLAN_MODE_ACTIVE_PROMPT;
		return { systemPrompt: [...base, addition] };
	});

	pi.on("tool_call", (event, ctx) => {
		const toolName = typeof event.toolName === "string" ? event.toolName : "";
		const input = event.input && typeof event.input === "object" ? (event.input as Record<string, unknown>) : {};
		return evaluatePlanToolCall({ toolName, input }, contextCwd(ctx), planState().enabled);
	});

	/**
	 * Apre la revisione in Studio e applica la decisione. Condivisa fra lo
	 * strumento (turno in corso) e `/studio-plan review` (sessione ferma).
	 */
	const review = async (
		ctx: PlanContext | undefined,
		slug: string,
		title: string,
		signal?: AbortSignal
	): Promise<
		| { decision: PlanReviewDecision; planFilePath: string; savedPath: string | null; content: string }
		| { error: string }
	> => {
		const planFilePath = `local://${slug}-plan.md`;
		const localPath = join(localRootOf(ctx), `${slug}-plan.md`);
		if (!existsSync(localPath)) {
			return {
				error: tr(
					`File del piano non trovato: ${planFilePath}. Scrivi prima li' il ${isLab ? "brief" : "piano"}, poi invia di nuovo.`,
					`Plan file not found: ${planFilePath}. Write the ${isLab ? "brief" : "plan"} there first, then submit again.`
				)
			};
		}
		const content = readFileSync(localPath, "utf8");
		if (!content.trim())
			return {
				error: tr(
					`Il file del ${isLab ? "brief" : "piano"} e' vuoto: ${planFilePath}.`,
					`${isLab ? "Brief" : "Plan"} file is empty: ${planFilePath}.`
				)
			};
		if (!ctx?.ui)
			return {
				error: tr(
					"Nessuna interfaccia di OMP Studio e' collegata a questa sessione.",
					"No OMP Studio UI is attached to this session."
				)
			};

		const state = planState();
		state.planFilePath = planFilePath;
		state.title = title;
		if (isLab) {
			state.kind = "lab";
		}
		persist();
		publish(ctx);

		const meta: Record<string, unknown> = { v: 1, slug, title, planFilePath, localPath };
		if (isLab) {
			meta.kind = "lab";
		}
		const raw = await ctx.ui.editor(`${PLAN_REVIEW_TITLE_PREFIX}${JSON.stringify(meta)}`, content, { signal });
		const decision = parseDecision(raw);

		// Nel Laboratorio sono ammesse soltanto le due modalita' "compact" o "keep" (default "compact")
		if (isLab) {
			if (decision.mode !== "keep") {
				decision.mode = "compact";
			}
		}

		// Le modifiche fatte in revisione arrivano subito su disco, come in omp.
		if (decision.content !== undefined && decision.content !== content && decision.content.trim()) {
			writeFileSync(localPath, decision.content, "utf8");
		}
		// Senza modifiche nella card si rilegge il file: «Apri nell'editor» puo'
		// averlo cambiato mentre la revisione era aperta.
		let finalContent = content;
		if (decision.content?.trim()) finalContent = decision.content;
		else {
			try {
				finalContent = readFileSync(localPath, "utf8") || content;
			} catch {
				finalContent = content;
			}
		}

		let savedPath: string | null = null;
		if (decision.action === "approve") {
			if (isLab) {
				const workspaceDir = process.env.OMP_LAB_WORKSPACE || contextCwd(ctx);
				try {
					savedPath = saveLabBriefAndMarker(workspaceDir, slug, finalContent, process.env.OMP_LAB_PROJECT_PATH || null);
					state.briefApproved = true;
					await setEnabled(ctx, false);
				} catch (error) {
					const message = tr(
						`Salvataggio brief in .lab/brief.md non riuscito: ${error instanceof Error ? error.message : String(error)}`,
						`Saving the brief to .lab/brief.md failed: ${error instanceof Error ? error.message : String(error)}`
					);
					ctx.ui.notify(message, "error");
					// All'agente non si dice «approvato»: la scrittura e' ancora chiusa.
					return { error: message };
				}
			} else {
				if (decision.autosave !== false) {
					try {
						savedPath = savePlanCopy(contextCwd(ctx), title, finalContent);
					} catch (error) {
						ctx.ui.notify(
							 tr(
							  `Copia del piano in .omp/plans non riuscita: ${error instanceof Error ? error.message : String(error)}`,
							  `Copying the plan to .omp/plans failed: ${error instanceof Error ? error.message : String(error)}`
							 ),
							 "warning"
						);
					}
				}
				await setEnabled(ctx, false);
			}
		} else if (decision.action === "save") {
			if (isLab) {
				// Nel Laboratorio "Salva ed esci" salva la bozza ma mantiene la guardia CHIUSA (non e' approvazione)
				const workspaceDir = process.env.OMP_LAB_WORKSPACE || contextCwd(ctx);
				try {
					const labDir = join(workspaceDir, ".lab");
					mkdirSync(labDir, { recursive: true });
					const draftPath = join(labDir, "brief-draft.md");
					writeFileSync(draftPath, finalContent, "utf8");
					savedPath = ".lab/brief-draft.md";
				} catch (error) {
					ctx.ui.notify(
						tr(
							`Bozza del brief non salvata: ${error instanceof Error ? error.message : String(error)}`,
							`Brief draft not saved: ${error instanceof Error ? error.message : String(error)}`
						),
						"error"
					);
				}
				rmSync(join(workspaceDir, ".lab", ".brief-approved.json"), { force: true });
				state.briefApproved = false;
				state.enabled = true;
				persist();
				publish(ctx);
			} else {
				try {
					savedPath = savePlanCopy(contextCwd(ctx), title, finalContent);
				} catch (error) {
					ctx.ui.notify(
						 tr(
						  `Copia del piano in .omp/plans non riuscita: ${error instanceof Error ? error.message : String(error)}`,
						  `Copying the plan to .omp/plans failed: ${error instanceof Error ? error.message : String(error)}`
						 ),
						 "warning"
					);
				}
				await setEnabled(ctx, false);
			}
		} else if (decision.action === "refine" || decision.action === "cancel") {
			if (isLab) {
				const workspaceDir = process.env.OMP_LAB_WORKSPACE || contextCwd(ctx);
				rmSync(join(workspaceDir, ".lab", ".brief-approved.json"), { force: true });
				state.briefApproved = false;
				state.enabled = true;
				persist();
				publish(ctx);
			}
		}

		return { decision, planFilePath, savedPath, content: finalContent };
	};

	pi.registerTool({
		name: PLAN_SUBMIT_TOOL,
		// Senza, dopo `/reload` o partendo col Piano gia' attivo omp lo monta come
		// comando bash, che il Piano limita e il Laboratorio vieta.
		loadMode: "essential",
		label: isLab ? tr("Invio brief del Laboratorio", "Studio Lab Brief Submit") : tr("Invio piano", "Studio Plan Submit"),
		description: isLab
			? "Submit the brief written to local://<slug>-plan.md for review in OMP Studio. Only available while brief review is pending. Blocks until the user decides: returns requested changes (update the brief and submit again) or approval (stop immediately)."
			: "Submit the plan written to local://<slug>-plan.md for review in OMP Studio. Only available while Studio plan mode is active. " +
			  "Blocks until the user decides: returns requested changes (update the plan and submit again) or approval (stop immediately).",
		parameters: z.object({
			slug: z.string().describe("Plan slug: the <slug> of local://<slug>-plan.md (letters, numbers, _ and -)."),
			title: z.string().optional().describe("Short human-readable plan title shown to the user.")
		}),
		approval: "read",
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			if (ctx?.agent?.kind === "sub") {
				return text("Subagents cannot submit plans or brief reviews. Only the main agent can submit.", undefined, true);
			}
			const state = planState();
			if (!state.enabled && (!isLab || state.briefApproved)) {
				return text(isLab ? "Studio Lab brief review is not active." : "Studio plan mode is not active: there is nothing to submit.", undefined, true);
			}
			const slug = normalizePlanSlug(typeof params?.slug === "string" ? params.slug : "");
			if (!slug) return text("Invalid slug: use letters, numbers, underscores or hyphens.", undefined, true);
			const title = (typeof params?.title === "string" && params.title.trim()) || slug.replace(/[-_]+/g, " ");
			const outcome = await review(ctx, slug, title, signal);
			if ("error" in outcome) return text(outcome.error, undefined, true);
			return text(decisionResultText(outcome.decision, outcome.planFilePath, outcome.savedPath, isLab), {
				action: outcome.decision.action,
				mode: outcome.decision.mode,
				role: outcome.decision.role,
				planFilePath: outcome.planFilePath,
				savedPath: outcome.savedPath,
				// `details` non va al modello: Studio ci legge il piano/brief finale.
				planContent: outcome.decision.action === "approve" ? outcome.content : undefined
			});
		}
	});

	pi.registerCommand("studio-plan", {
		description: tr(
			"OMP Studio: modalita' Piano della chat GUI (on|off|status|review)",
			"OMP Studio: GUI chat plan mode (on|off|status|review)"
		),
		handler: async (args, ctx) => {
			if (ctx?.agent?.kind === "sub") return;
			const state = planState();
			const op = args.trim().split(/\s+/)[0]?.toLowerCase() || "status";
			if (op === "on") {
				await setEnabled(ctx, true);
				return;
			}
			if (op === "off") {
				if (isLab && !state.briefApproved) {
					ctx?.ui?.notify(
						tr(
							"Nel Laboratorio la modalita' Piano e' obbligatoria fino all'approvazione del brief.",
							"In the Lab, plan mode is mandatory until the brief is approved."
						),
						"warning"
					);
					publish(ctx);
					return;
				}
				await setEnabled(ctx, false);
				return;
			}
			if (op === "review") {
				// Sessione ferma: la revisione non deve tenere bloccata la risposta
				// di `prompt`, quindi parte senza attendere e applica l'esito dopo.
				const slug = normalizePlanSlug(state.planFilePath ?? "");
				if (!slug) {
					ctx?.ui?.notify(
						isLab
							? tr("Nessun brief da rivedere in questa sessione.", "No brief to review in this session.")
							: tr("Nessun piano da rivedere in questa sessione.", "No plan to review in this session."),
						"info"
					);
					return;
				}
				const title = state.title ?? slug;
				void review(ctx, slug, title).then((outcome) => {
					if ("error" in outcome) {
						ctx?.ui?.notify(outcome.error, "warning");
						return;
					}
					if (outcome.decision.action === "refine") {
						// Il commento dell'utente apre la bolla (Studio la marca «Piano»);
						// l'istruzione per l'agente segue su una riga a parte.
						const feedback = outcome.decision.feedback?.trim() || decisionResultText(outcome.decision, outcome.planFilePath, null, isLab);
						pi.sendUserMessage?.(
							`${feedback}\n\n(Update ${outcome.planFilePath} and submit it again with ${PLAN_SUBMIT_TOOL}.)`
						);
					}
				});
				return;
			}
			publish(ctx);
		}
	});
}
