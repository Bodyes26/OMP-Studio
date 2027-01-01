// Decisione pura della sospensione delle chat inattive (PERF-026).
//
// Perche' un file a parte: la regola «questa chat puo' dormire?» e' quella che
// sbaglia davvero e va provata con un orologio finto, senza importare la
// sessione (che tocca Tauri e Svelte). La sessione costruisce lo snapshot e
// chiama `sleepBlockReason`; qui non si legge ne' si scrive nulla.

/** Perche' una chat non puo' ancora chiudere il suo processo omp. */
export type SleepBlockReason =
	| 'disabled'
	| 'visible'
	| 'remote-observer'
	| 'exited'
	| 'opening'
	| 'not-ready'
	| 'unknown-state'
	| 'no-session-file'
	| 'empty-choices'
	| 'streaming'
	| 'compacting'
	| 'retrying'
	| 'awaiting-run'
	| 'run-active'
	| 'background-pending'
	| 'pending-ui'
	| 'stream-ask'
	| 'inferred-attention'
	| 'quota-block'
	| 'plan-review'
	| 'plan-handoff'
	| 'queued-messages'
	| 'startup-prompts'
	| 'held-prompts'
	| 'seeded-prompt'
	| 'scheduled-messages'
	| 'subagents'
	| 'background-jobs'
	| 'loop'
	| 'goal'
	| 'automation'
	| 'btw'
	| 'branch'
	| 'dictation'
	| 'terminal-surface'
	| 'remote-owner'
	| 'lab-work'
	| 'volatile'
	| 'idle';

/**
 * Fotografia di tutto cio' che tiene viva una chat. Ogni campo corrisponde a
 * una ragione di `SleepBlockReason`: se ne manca uno, la chat puo' chiudere un
 * processo che stava ancora servendo qualcuno.
 */
export interface SleepSnapshot {
	/** La chat e' a schermo (o sta per esserlo): non si sospende mai. */
	visible: boolean;
	/** Telefono, PWA o altra finestra stanno seguendo questa chat. */
	remoteObserving: boolean;
	/** Apertura, risveglio o chiusura in corso. */
	opening: boolean;
	ready: boolean;
	attached: boolean;
	exited: boolean;
	/**
	 * Lo stato del processo e' noto: `agentState` non e' `unknown` e l'omp
	 * dell'host dichiara la quiete (`isSettled`). Un omp vecchio o uno stato
	 * ancora non letto non si toccano.
	 */
	stateKnown: boolean;
	streaming: boolean;
	compacting: boolean;
	retrying: boolean;
	awaitingRun: boolean;
	runActive: boolean;
	backgroundPending: boolean;
	pendingUi: boolean;
	streamAsk: boolean;
	inferredAttention: boolean;
	quotaBlock: boolean;
	planReview: boolean;
	planHandoff: boolean;
	queuedMessages: boolean;
	startupPrompts: boolean;
	heldPrompts: boolean;
	seededPrompt: boolean;
	scheduledMessages: boolean;
	subagentsActive: boolean;
	backgroundJobs: boolean;
	loopActive: boolean;
	goalActive: boolean;
	automation: boolean;
	btwActive: boolean;
	branchBusy: boolean;
	dictationActive: boolean;
	terminalSurface: boolean;
	remoteOwner: boolean;
	labWithWork: boolean;
	persistedSession: boolean;
	/** Una chat vuota con scelte non riapplicabili (Piano, prewalk o un ripristino fallito). */
	emptyChatBlocked: boolean;
	/**
	 * La sessione ha eseguito `eval` o avviato un servizio con nome: variabili
	 * di shell e kernel REPL vivono nel processo e morirebbero con lui.
	 */
	volatile: boolean;
	lastActivityAt: number;
	idleMinutes: number;
}

/**
 * Restituisce la ragione per cui la chat deve restare sveglia, oppure `null`
 * quando puo' dormire. L'ordine mette prima cio' che non si puo' proprio
 * toccare (disattivato, visibile, processo in volo) e per ultime le due soglie
 * di tempo (stato volatile a 4x, inattivita' normale).
 */
export function sleepBlockReason(snapshot: SleepSnapshot, now: number): SleepBlockReason | null {
	if (!snapshot.idleMinutes || snapshot.idleMinutes <= 0) return 'disabled';
	if (snapshot.visible) return 'visible';
	if (snapshot.remoteObserving) return 'remote-observer';
	if (snapshot.exited) return 'exited';
	if (snapshot.opening) return 'opening';
	if (!snapshot.ready || !snapshot.attached) return 'not-ready';
	if (!snapshot.stateKnown) return 'unknown-state';
	if (!snapshot.persistedSession) return 'no-session-file';
	if (snapshot.emptyChatBlocked) return 'empty-choices';
	if (snapshot.streaming) return 'streaming';
	if (snapshot.compacting) return 'compacting';
	if (snapshot.retrying) return 'retrying';
	if (snapshot.awaitingRun) return 'awaiting-run';
	if (snapshot.runActive) return 'run-active';
	if (snapshot.backgroundPending) return 'background-pending';
	if (snapshot.pendingUi) return 'pending-ui';
	if (snapshot.streamAsk) return 'stream-ask';
	if (snapshot.inferredAttention) return 'inferred-attention';
	if (snapshot.quotaBlock) return 'quota-block';
	if (snapshot.planReview) return 'plan-review';
	if (snapshot.planHandoff) return 'plan-handoff';
	if (snapshot.queuedMessages) return 'queued-messages';
	if (snapshot.startupPrompts) return 'startup-prompts';
	if (snapshot.heldPrompts) return 'held-prompts';
	if (snapshot.seededPrompt) return 'seeded-prompt';
	if (snapshot.scheduledMessages) return 'scheduled-messages';
	if (snapshot.subagentsActive) return 'subagents';
	if (snapshot.backgroundJobs) return 'background-jobs';
	if (snapshot.loopActive) return 'loop';
	if (snapshot.goalActive) return 'goal';
	if (snapshot.automation) return 'automation';
	if (snapshot.btwActive) return 'btw';
	if (snapshot.branchBusy) return 'branch';
	if (snapshot.dictationActive) return 'dictation';
	if (snapshot.terminalSurface) return 'terminal-surface';
	if (snapshot.remoteOwner) return 'remote-owner';
	if (snapshot.labWithWork) return 'lab-work';
	const idleMs = snapshot.idleMinutes * 60_000;
	// Variabili di shell e kernel `eval` restano solo nel processo omp: chi li
	// ha usati negli ultimi turni resta sveglio almeno il quadruplo della
	// soglia, cosi' un ritorno sulla chat non trova lo stato perso.
	if (snapshot.volatile && now - snapshot.lastActivityAt < idleMs * 4) return 'volatile';
	if (now - snapshot.lastActivityAt < idleMs) return 'idle';
	return null;
}

/** Vero quando la chat puo' chiudere il processo in questo istante. */
export function sleepDue(snapshot: SleepSnapshot, now: number): boolean {
	return sleepBlockReason(snapshot, now) === null;
}

/**
 * Il tool che rende il processo non sostituibile: `eval` (kernel e variabili
 * REPL) e `bash` con un servizio nominato (`name` non vuoto, «Managed service
 * execution» di omp). Un `job` di solo stato non conta.
 */
export function isVolatileTool(toolName: string, args?: Record<string, unknown> | null): boolean {
	if (toolName === 'eval') return true;
	if (toolName !== 'bash') return false;
	return typeof args?.name === 'string' && args.name.trim().length > 0;
}

/**
 * Una `bash` che lancia un processo con `nohup` o in secondo piano (`&`) puo'
 * lasciare un servizio vivo anche se omp non lo riporta tra i job: se non e'
 * gia' in `backgroundJobs`, va trattata come stato volatile.
 */
export function bashLeavesBackgroundJob(args?: Record<string, unknown> | null): boolean {
	const raw = args?.command ?? args?.cmd;
	if (typeof raw !== 'string') return false;
	const command = raw.trim();
	if (!command) return false;
	if (/\bnohup\b/.test(command)) return true;
	// `&` isolato in fondo o prima di disown: esclude `&&` e i redirect `>&`.
	return /(?:^|[^&>])&\s*(?:#.*)?$/.test(command)
		|| /(?:^|[^&>])&\s+(?:disown|wait|true)\b/.test(command);
}
