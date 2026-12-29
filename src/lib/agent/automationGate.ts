/**
 * Perche' un task in coda non puo' partire.
 *
 * Vive fuori dai componenti e dalle rune: la decisione e' aritmetica sui dati
 * di sessione, quindi resta verificabile dagli smoke test che girano con il
 * solo type-stripping di Node.
 *
 * Il contratto ha due meta'. La prima e' `ready`: l'unica risposta che la
 * coda usa per decidere. La seconda e' la spiegazione (`label`, `detail`,
 * `hint`): serve all'interfaccia per dire *cosa* blocca invece di limitarsi a
 * spegnere il pulsante. Prima di questo modulo il motivo era una stringa
 * libera confrontata con l'etichetta "Pronto": bastava tradurla per
 * trasformare un blocco in un via libera.
 *
 * Distinzione che regge tutto il resto: una domanda posta col tool `ask`
 * sospende davvero il processo omp (aspetta il frame di risposta su stdin),
 * mentre una domanda dedotta a fine turno dall'analisi semantica e' solo
 * conversazionale. La prima blocca la coda, la seconda la accompagna con una
 * nota. Confonderle significava non poter avviare nulla perche' il modello
 * aveva chiuso con "vuoi che faccia anche questo?".
 */

import { m } from '#lib/paraglide/messages.js';
import type { AgentState } from '#lib/stores/projects.svelte.ts';
import type { AutoDispatchHold } from '#lib/lanes/queueDispatch.ts';

export type AutomationBlock =
	| 'ready'
	| 'busy'
	| 'no-session'
	| 'starting'
	| 'question'
	| 'quota'
	| 'working'
	| 'loop'
	| 'compacting'
	| 'background'
	| 'terminal-input'
	| 'terminal-unknown'
	/** Macchina dell'altra copia spenta (F6). */
	| 'offline'
	/** Macchina in linea ma con una versione incompatibile: non e' spenta (F13). */
	| 'incompatible'
	/** Permesso Agenti spento sul collegamento verso quella macchina (F6). */
	| 'forbidden';

export interface AutomationGate {
	/** Vero solo quando un task puo' partire adesso. */
	ready: boolean;
	/**
	 * L'auto-dispatch e' piu' prudente del click: aspetta la classificazione
	 * post-turno e non scavalca una domanda testuale dedotta.
	 */
	autoDispatchReady: boolean;
	block: AutomationBlock;
	/** Etichetta breve per chip e tooltip. */
	label: string;
	/** Cosa blocca, con la domanda reale della chat quando esiste. */
	detail: string;
	/** Cosa fare per sbloccare. Vuoto quando non c'e' nulla da fare. */
	hint: string;
	/** Il blocco si risolve rispondendo in chat. */
	needsAnswer: boolean;
	/** Domanda dedotta o attesa dell'auto-avvio: informativa, il click manuale resta possibile. */
	note: string | null;
}

/** Stato della sessione GUI che conta per l'avvio di un task. */
export interface GuiGateSnapshot {
	ready: boolean;
	attached: boolean;
	streaming: boolean;
	compacting: boolean;
	/** Domanda del tool `ask`: il processo omp e' sospeso in attesa. */
	blockingQuestion: string | null;
	/** Titolo del blocco di quota non ancora archiviato. */
	quotaBlock: string | null;
	/** Analisi post-turno ancora in corso. */
	inferencePending: boolean;
	/** Domanda dedotta a fine turno: il processo e' libero, ma puo' richiedere una risposta. */
	inferredQuestion: string | null;
	/**
	 * Turno ceduto ma sessione non ancora quieta (omp 18.8 `session_settled`):
	 * subagenti asincroni, bash in background o coda possono risvegliarla.
	 * Assente o falso con un omp che non riporta la quiete.
	 */
	backgroundWork?: boolean;
	/**
	 * Run vivo da `agent_start` allo yield (`SettleState.running`). Resta vero
	 * nelle pause in cui `streaming` e' spento: fra un giro di tool e l'altro,
	 * durante l'attesa di un nuovo tentativo, nella compattazione che continua
	 * il run.
	 */
	runActive?: boolean;
	/** Prompt ammesso da omp ma `agent_start` non ancora arrivato. */
	awaitingRun?: boolean;
	/** omp aspetta per ritentare la chiamata al modello (`auto_retry_start`). */
	retrying?: boolean;
	/** Steer o follow-up nella coda nativa di omp: faranno partire un altro turno. */
	nativeQueue?: boolean;
	/** Subagenti ancora in corsa (solo con un omp che non riporta la quiete). */
	subagentsRunning?: boolean;
	/**
	 * Un /loop e' attivo (anche in pausa o fra due giri): la sessione e'
	 * occupata. Fra un giro e l'altro omp e' fermo per 800 ms e un task della
	 * coda si infilerebbe come se fosse un giro. Facoltativo per i chiamanti
	 * che non conoscono il loop.
	 */
	loopActive?: boolean;
	/**
	 * Obiettivo attivo o in definizione: omp prosegue da solo fra un turno e
	 * l'altro (o l'intervista occupa il composer), quindi la sessione e'
	 * occupata anche quando nessun turno e' in corso. Facoltativo per gli
	 * snapshot scritti prima dell'obiettivo guidato.
	 */
	goalHold?: boolean;
}

/**
 * Stato del terminale (TUI) che conta per l'avvio di un task. Lo stato viene
 * dal titolo che omp scrive con OSC 0/2 (`\u03c0 >`, `\u03c0 :`, `\u03c0 !`):
 * vedi `docs/ARCHITECTURE.md` per i suoi limiti.
 */
export interface TerminalGateExtras {
	/**
	 * Studio ha appena scritto un task nel PTY e omp non ha ancora portato il
	 * titolo a `working`: senza, la coda vedeva il vecchio `idle` e spediva il
	 * task successivo sopra quello appena consegnato.
	 */
	awaitingStart?: boolean;
	/** omp segnala lavoro con la barra di avanzamento OSC 9;4 (se attiva). */
	progressActive?: boolean;
}

export type AutomationGateInput =
	| { surface: 'gui'; busy: boolean; session: GuiGateSnapshot | null }
	| ({ surface: 'terminal'; busy: boolean; inputPending: boolean; agentState: AgentState } & TerminalGateExtras);

function gate(
	block: AutomationBlock,
	label: string,
	detail: string,
	hint: string,
	options: { needsAnswer?: boolean; note?: string | null; pauseAutoDispatch?: boolean } = {}
): AutomationGate {
	return {
		ready: block === 'ready',
		autoDispatchReady: block === 'ready' && options.pauseAutoDispatch !== true,
		block,
		label,
		detail,
		hint,
		needsAnswer: options.needsAnswer === true,
		note: options.note ?? null
	};
}

/** Tronca la domanda: nel riquadro serve il senso, non il turno intero. */
function excerpt(text: string, max = 180): string {
	const compact = text.replace(/\s+/g, ' ').trim();
	if (compact.length <= max) return compact;
	return `${compact.slice(0, max - 1).trimEnd()}\u2026`;
}

/**
 * Il blocco dipende dall'agente della corsia, non dal task: `Principale` e'
 * viva ma occupata. In questo caso la coda non si ferma, si sposta (W09): il
 * click apre il prompt della nuova corsia invece della spiegazione del blocco.
 * Domande in attesa, quota e sessioni assenti restano blocchi da risolvere.
 */
export function isLaneRoutable(gate: AutomationGate): boolean {
	switch (gate.block) {
		case 'ready':
		case 'busy':
		case 'working':
		case 'loop':
		case 'starting':
		case 'compacting':
		case 'background':
		case 'terminal-input':
			return true;
		default:
			return false;
	}
}

/**
 * Un task puo' partire nella corsia del suo ramo (CMP-020)? La consegna apre
 * da se' la sessione, quindi una corsia che non ne ha ancora una non e' un
 * blocco: trattarla come tale chiudeva subito il ramo appena creato. In una
 * corsia che esisteva gia', una sessione in apertura e' pero' una chat che
 * qualcuno sta riprendendo: li' si aspetta.
 */
export function canOpenForTask(
	gate: AutomationGate,
	lane: { created: boolean; opening: boolean }
): boolean {
	if (gate.ready || gate.block === 'no-session') return true;
	return gate.block === 'starting' && (lane.created || !lane.opening);
}

/** Perche' l'auto-avvio acceso non apre nulla; `detail` dice cosa occupa la Principale. */
export function autoDispatchWaitNote(hold: AutoDispatchHold, detail: string): string {
	switch (hold) {
		case 'manual-lanes-active':
			return m.queue_auto_wait_manual_lanes({ reason: detail });
		case 'auto-slot-busy':
			return m.queue_auto_wait_auto_slot({ reason: detail });
		case 'main-blocked':
			return m.dispatch_main_blocked({ detail });
		case 'no-worktree-support':
			return m.lane_dispatch_blocked_detail();
	}
}

export function resolveAutomationGate(input: AutomationGateInput): AutomationGate {
	if (input.busy) {
		return gate(
			'busy',
			m.ui__page_operazione_in_corso_6690(),
			m.gate_detail_busy(),
			m.gate_hint_busy()
		);
	}

	if (input.surface === 'terminal') {
		if (input.inputPending) {
			return gate(
				'terminal-input',
				m.ui__page_completa_il_testo_nel_terminale_a985(),
				m.gate_detail_terminal_input(),
				m.gate_hint_terminal_input()
			);
		}
		if (input.agentState === 'working' || input.awaitingStart || input.progressActive) {
			return gate('working', m.gate_label_working(), m.gate_detail_working(), m.gate_hint_working());
		}
		if (input.agentState === 'attention') {
			return gate(
				'question',
				m.ui__page_omp_aspetta_una_risposta_1202(),
				m.gate_detail_question_generic(),
				m.gate_hint_question(),
				{ needsAnswer: true }
			);
		}
		// `finished` e' un `idle` che l'utente non ha ancora visto (il lavoro e'
		// finito mentre guardava un altro progetto): la coda puo' ripartire.
		if (input.agentState !== 'idle' && input.agentState !== 'finished') {
			return gate(
				'terminal-unknown',
				m.ui__page_stato_omp_non_disponibile_194d(),
				m.gate_detail_unknown(),
				m.gate_hint_unknown()
			);
		}
		return gate('ready', m.page_agent_state_ready(), m.gate_detail_ready(), '');
	}

	const session = input.session;
	if (!session) {
		return gate(
			'no-session',
			m.gate_label_no_session(),
			m.gate_detail_no_session(),
			m.gate_hint_no_session()
		);
	}

	// La domanda viene prima dello streaming: quando `ask` e' aperto la
	// sessione risulta ancora in streaming, ma l'informazione utile e' la
	// domanda, non il turno in corso.
	if (session.blockingQuestion) {
		const question = excerpt(session.blockingQuestion);
		return gate(
			'question',
			m.ui__page_omp_aspetta_una_risposta_1202(),
			question ? m.gate_detail_question({ question }) : m.gate_detail_question_generic(),
			m.gate_hint_question(),
			{ needsAnswer: true }
		);
	}

	if (session.quotaBlock) {
		return gate(
			'quota',
			m.gate_label_quota(),
			m.gate_detail_quota({ reason: excerpt(session.quotaBlock) }),
			m.gate_hint_quota(),
			{ needsAnswer: true }
		);
	}

	if (!session.ready || !session.attached) {
		return gate(
			'starting',
			m.gate_label_starting(),
			m.gate_detail_starting(),
			m.gate_hint_starting()
		);
	}

	if (session.loopActive) {
		return gate('loop', m.gate_label_loop(), m.gate_detail_loop(), m.gate_hint_loop());
	}

	if (session.streaming || session.runActive || session.awaitingRun || session.retrying) {
		return gate('working', m.gate_label_working(), m.gate_detail_working(), m.gate_hint_working());
	}

	if (session.goalHold) {
		return gate('working', m.gate_label_goal(), m.gate_detail_goal(), m.gate_hint_goal());
	}

	if (session.compacting) {
		return gate(
			'compacting',
			m.ui__page_compattazione_in_corso_538c(),
			m.gate_detail_compacting(),
			m.gate_hint_compacting()
		);
	}

	// Dopo lo stato occupato vero: un nuovo task partirebbe sopra un lavoro che
	// sta per risvegliare l'agente. Come `working`, la coda si sposta di corsia.
	if (session.backgroundWork || session.nativeQueue || session.subagentsRunning) {
		return gate(
			'background',
			m.gate_label_background(),
			m.gate_detail_background(),
			m.gate_hint_background()
		);
	}

	const inferred = session.inferredQuestion?.trim();
	return gate('ready', m.page_agent_state_ready(), m.gate_detail_ready(), '', {
		note: inferred ? m.gate_note_inferred_question({ question: excerpt(inferred) }) : null,
		pauseAutoDispatch: session.inferencePending || Boolean(inferred)
	});
}

/** Stato del collegamento verso la macchina di un'altra copia (F6, MI-3). */
export interface RemoteGateInput {
	/** Nome mostrato della macchina. */
	machine: string;
	/** Il collegamento la raggiunge adesso. */
	online: boolean;
	/** La versione di Studio la' parla la stessa lingua di questa. */
	compatible: boolean;
	/** Il permesso Agenti del collegamento e' acceso. */
	agentsAllowed: boolean;
}

/**
 * Cancello della coda per una copia che vive su un'altra macchina (F6, MI-3).
 *
 * Lo stato della sessione locale non dice nulla su di la': una copia remota
 * senza chat aperta qui non ha una `Session` registrata e finiva in «Nessuna
 * sessione», un blocco che non esiste. Quello che si sa davvero e' lo stato
 * del collegamento: spenta, incompatibile, permesso Agenti spento. Il resto
 * lo decide l'host quando riceve `run_task`, e il suo esito arriva come
 * blocco o errore (MI-2). Una macchina incompatibile non si legge come
 * spenta: sono due rimedi diversi (F13).
 */
export function remoteAutomationGate(input: RemoteGateInput): AutomationGate {
	if (!input.online) {
		return gate(
			'offline',
			m.machines_state_offline(),
			m.machines_error_unreachable({ machine: input.machine }),
			''
		);
	}
	if (!input.compatible) {
		return gate(
			'incompatible',
			m.machines_state_incompatible(),
			m.machines_error_incompatible({ machine: input.machine }),
			''
		);
	}
	if (!input.agentsAllowed) {
		return gate(
			'forbidden',
			m.machines_permission_agents_off(),
			m.machines_permission_agents_detail({ machine: input.machine }),
			m.machines_permission_agents_hint()
		);
	}
	// Pronto: il lavoro parte di la', e la riga della coda lo dice prima del
	// click invece di lasciarlo scoprire dall'esito.
	return gate('ready', m.machines_start_on({ machine: input.machine }), '', '');
}
