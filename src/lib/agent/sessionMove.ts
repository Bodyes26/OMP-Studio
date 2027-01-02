/**
 * Cambiare macchina da una chat (R-MI-14, R-MI-62, R-MI-63).
 *
 * Tre esiti, decisi da `decideSwitch` (puro, provato):
 * - chat vuota: si passa subito alla copia gemella, senza domande e senza
 *   spostare la conversazione (D3: prima una chat vuota passava dallo
 *   spostamento completo e si fermava su «Le copie non sono sullo stesso
 *   commit» solo perche' la partenza era indietro);
 * - chat ferma: si sposta come in R-MI-14, ma prima Studio allinea da solo i
 *   commit delle due copie (fast-forward e, se divergono senza conflitto,
 *   l'unione di R-MI-61) e si ferma soltanto davanti a un conflitto vero;
 * - agente (o subagenti) al lavoro o domanda in attesa: la scheda propone
 *   subito di interrompere, spostare e riprendere di la' (R-MI-101); se non si
 *   sceglie, lo spostamento parte da se' a lavoro finito, con «Annulla».
 *
 * Le modifiche non committate seguono il cambio senza chiedere (R-MI-63): un
 * avviso con «Annulla» le riporta indietro con lo stesso procedimento.
 *
 * S11-S2: il JSONL viaggia com'è e lo stato vive nei marker del backend. Un
 * errore di trasporto non è un rifiuto: l'import si ripete con lo stesso
 * transcript (stessa versione) e, se resta incerto, la partenza resta
 * protetta finché non è la destinazione a confermare — mai due scrittori.
 * «Annulla» della prenotazione resta finché la prenotazione vale (S11-S3).
 *
 * T11-S1: una destinazione già avanti è un arrivo riuscito, non un rifiuto
 * che riaprirebbe la partenza. T11-S3: la partenza dichiara l'origine del
 * proprio arrivo e l'identità del trasferimento, che la destinazione verifica.
 * T11-S4: se nessun tentativo è partito davvero (macchina spenta prima
 * dell'invio) l'esito è un rifiuto certo e la partenza torna scrivibile.
 */

import { sleep } from '../utils/sleep.ts';
import { invoke as localInvoke } from '@tauri-apps/api/core';
import { invoke, LOCAL_MACHINE, BackendRouteError, routeErrorText } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { laneSessionKey, sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { getDirtyEditorPaths, getDirtyFilesForProject, saveEditorFiles } from '#lib/editor/editorActivity.svelte.ts';
import { studioLog } from '#lib/diagnostics/studioLog.ts';
import { m } from '#lib/paraglide/messages.js';
import { busyPaths, type CopySyncReport } from '#lib/stores/copySync.svelte.ts';
import {
	finishChanges,
	machineTrueId,
	MoveNotFinishedError,
	moveChangesBetween,
	receiveChanges,
	snapshotChanges,
	type WipMove
} from '#lib/stores/copyMove.ts';
import { laneStore, type LaneRecord } from '#lib/stores/lanes.svelte.ts';
import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
import { machineName as peerName } from '#lib/stores/projectMachines.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { samePathLoose } from '#lib/stores/remoteQueue.ts';
import { laneOrchestrator } from '#lib/lanes/laneOrchestrator.svelte.ts';
import { MAIN_LANE_ID, type LaneId, type ProjectId } from '#lib/types/lanes.ts';
import {
	alignUntilSettled,
	alignVerdict,
	decideSwitch,
	isBlocked,
	type AlignVerdict,
	type SettledVerdict,
	type CopyOccupation,
	type SwitchBlocked
} from './machineSwitch.ts';
import { beginTransit, endTransit, updateTransit, type TransitPhase, type TransitTicket } from './machineTransit.ts';
import type { AgentSession } from './session.svelte';

/** Nome vero anche per questa macchina: lo stato si legge pure dalle altre (R-MI-102). */
function machineName(machineId: string | undefined): string {
	const local = !machineId || machineId === LOCAL_MACHINE;
	return (local && linkStore.status.name) || peerName(machineId);
}

/** Le due estremita' di uno spostamento: dicono in quali corsie si vede. */
export interface MovePair {
	from: Project;
	to: Project;
	toLane: string;
	sessionId: string;
}

export interface SessionMoveResume {
	sessionId: string;
	lane: LaneId;
	model: string | null;
	/** Il lavoro e' stato interrotto per spostarlo: all'arrivo riparte (R-MI-101). */
	continueWork: boolean;
}

/**
 * Esito del cambio macchina. `pending` (uno spostamento gia' in corso) e
 * `deferred` dicono al chiamante di non attivare la copia di arrivo: ci
 * pensa lo spostamento quando arriva.
 */
export type SwitchResult = 'instant' | 'moved' | 'deferred' | 'pending' | 'blocked' | 'cancelled';

/**
 * Spostamenti in corso, per corsia (S3-17): un secondo clic non ne avvia un
 * altro. La chiave e' la corsia e non il `sessionId`, che cambia a meta'
 * allineamento (riapertura, import) e lasciava passare un secondo
 * trasferimento sulla stessa cartella.
 */
const running = new Set<string>();

// Avvisi sotto il composer: spostamento prenotato e modifiche portate.
//
// Vivono fuori dalle rune perche' li scrive il flusso del cambio macchina e li
// legge il composer di una corsia qualsiasi: un registro con ascoltatori, come
// `sessionRegistry`, evita stato reattivo in un modulo `.ts`.

export interface MachineSwitchNotice {
	id: number;
	kind: 'deferred' | 'moved' | 'moved-back';
	/** Macchina di destinazione (per `moved`, quella della partenza). */
	machine: string;
	/** Modifiche portate: zero quando non ce n'erano. */
	count: number;
}

interface MovedPayload {
	fromMachine: string | undefined;
	fromPath: string;
	toMachine: string | undefined;
	toPath: string;
}

interface DeferredSwitch {
	cancelled: boolean;
	/** Sessione che ha prenotato lo spostamento: se la corsia ne adotta un'altra, non parte. */
	sessionId: string;
}

/** La corsia che la copia di arrivo mostrera' davvero (puo' essere cambiata). */
function arrivalLaneKey(to: Project, laneId?: string): string {
	const live = projectStore.projects.find((copy) => copy.id === to.id);
	return laneSessionKey(to.id, laneId ?? live?.lane.laneId ?? to.lane.laneId);
}

const notices = new Map<string, MachineSwitchNotice>();
const pendingSwitches = new Map<string, DeferredSwitch>();
const movedPayloads = new Map<number, MovedPayload>();
const noticeTimers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let noticeSeq = 0;

/** Chi mostra o condivide gli spostamenti si iscrive e rilegge lo stato. */
export function subscribeMoves(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function emit(): void {
	for (const listener of listeners) listener();
}

export function machineSwitchNotice(sessionKey: string): MachineSwitchNotice | null {
	const notice = notices.get(sessionKey);
	if (!notice) return null;
	// La prenotazione esiste finché c'è: annullata, partita o sostituita non
	// deve lasciare sotto il composer un «Annulla» che non fa più nulla
	// (S11-S3, R-MI-62).
	if (notice.kind === 'deferred') {
		const deferred = pendingSwitches.get(sessionKey);
		if (!deferred) return null;
		// La prenotazione vale per *quella* chat: se la corsia ne ha ripresa
		// un'altra, «Annulla» fermerebbe uno spostamento che non parte più
		// (T11-S5). La sessione corrente la conosce il registro delle corsie.
		const current = sessionRegistry.findSessionByKey(sessionKey)?.sessionId;
		if (deferred.sessionId && current !== undefined && current !== deferred.sessionId) return null;
	}
	return notice;
}

function setNotice(sessionKey: string, notice: MachineSwitchNotice): void {
	notices.set(sessionKey, notice);
	clearTimeout(noticeTimers.get(sessionKey));
	noticeTimers.delete(sessionKey);
	// Gli avvisi di esito scadono da soli: un «Portate N modifiche» fuori tempo
	// confonde (S3-19). La prenotazione no: il comando «Annulla» è legato alla
	// prenotazione, non al timer, e resta finché la prenotazione è valida —
	// cioè finché l'utente non annulla, il trasferimento parte o la corsia
	// riprende un'altra chat. Con la scadenza di 30 s un turno lungo nascondeva
	// «Annulla» e lo spostamento partiva lo stesso (S11-S3).
	if (notice.kind !== 'deferred') {
		noticeTimers.set(sessionKey, setTimeout(() => {
			noticeTimers.delete(sessionKey);
			clearNotice(sessionKey, notice.id);
		}, notice.kind === 'moved-back' ? 5_000 : NOTICE_TTL_MS));
	}
	emit();
}

function clearNotice(sessionKey: string, id?: number): void {
	const current = notices.get(sessionKey);
	if (!current || (id !== undefined && current.id !== id)) return;
	notices.delete(sessionKey);
	// Il payload dell'«Annulla» vive quanto l'avviso: scaduto quello, non c'e'
	// piu' niente da riportare indietro.
	movedPayloads.delete(current.id);
	const timer = noticeTimers.get(sessionKey);
	if (timer !== undefined) {
		clearTimeout(timer);
		noticeTimers.delete(sessionKey);
	}
	emit();
}

/** «Annulla» sullo spostamento prenotato (R-MI-62): non parte piu'. */
export function cancelMachineSwitch(sessionKey: string): void {
	const deferred = pendingSwitches.get(sessionKey);
	if (deferred) {
		deferred.cancelled = true;
		pendingSwitches.delete(sessionKey);
	}
	// La scheda decisione dell'attesa si chiude con lo stesso comando: il
	// composer nascosto non e' l'unico posto da cui si annulla (COM-007).
	const entry = decisions.get(sessionKey);
	// Un passo gia' in corso non si chiude da qui: lo spostamento continua e
	// «Annulla» vale finche' si decide o si aspetta, altrimenti un secondo
	// comando lascerebbe la scheda dei passi senza trasferimento (F11-S2).
	if (entry && entry.request.phase !== 'running') {
		entry.cancelled = true;
		const resolve = entry.answer;
		entry.answer = null;
		resolve?.({ kind: 'cancel' });
		closeDecision(entry);
	}
	clearNotice(sessionKey);
}

// Scheda decisione dello spostamento (COM-005, COM-007).
//
// Il flusso non apre finestre: pubblica una richiesta e aspetta la risposta
// della scheda che prende il posto del composer. Blocchi e passi sono campi
// della stessa richiesta, cosi' la scheda cambia stato senza spostarsi:
// decisione, motivo con l'azione che lo risolve, passi in corso.
//
// Lo stato vive fuori dalle rune, come gli avvisi sotto il composer: lo
// scrive il flusso e lo legge la chat della corsia con un ascoltatore.

export type MoveDecisionStepKey = 'align' | 'transfer' | 'resume';

/** Passo dello spostamento: la scheda lo mostra mentre gira. */
export interface MoveDecisionStep {
	key: MoveDecisionStepKey;
	state: 'pending' | 'active' | 'done' | 'failed';
}

/** Perche' lo spostamento non parte, con l'azione che lo risolve. */
export type MoveBlock =
	| { reason: 'agent' | 'question'; machine: string; detail: string }
	| { reason: 'unsaved'; machine: string; files: string[]; projectId: ProjectId; folder: string; error?: string }
	| { reason: 'conflict'; machine: string; files: string[]; projectId: ProjectId }
	| { reason: 'align'; machine: string; detail: string }
	| { reason: 'offline'; machine: string }
	| { reason: 'model'; machine: string; model: string }
	| { reason: 'stop'; machine: string }
	| { reason: 'chat'; machine: string; detail: string };

export interface MoveDecisionRequest {
	id: number;
	/** La corsia (chat) che ha chiesto lo spostamento. */
	sessionKey: string;
	fromMachine: string;
	toMachine: string;
	fromProjectId: ProjectId;
	toProjectId: ProjectId;
	/** File modificati che viaggiano: zero quando non c'e' nulla da portare. */
	files: number;
	/** Modello della sessione assente sulla destinazione: predefinito e alternative. */
	model: { requested: string; fallback: string; choices: string[] } | null;
	/** Blocco attuale, oppure `null` quando si puo' procedere. */
	block: MoveBlock | null;
	/** Da quando si aspetta un blocco che si libera da solo (ms epoch). */
	waitingSince: number | null;
	/** «Interrompi e continua»: solo se a lavorare e' questa chat, non un'altra. */
	interrupt: 'available' | 'stopping' | null;
	/** Perche' l'interruzione chiesta non e' andata avanti. */
	interruptBlock: MoveBlock | null;
	/** Passi gia' avviati: vuoto finche' si decide. */
	steps: MoveDecisionStep[];
	/** `ask` = si decide o si aspetta; `running` = i passi girano. */
	phase: 'ask' | 'running';
	/** Da quando girano i passi (ms epoch). */
	startedAt?: number;
}

/** Risposta della scheda: continuare col modello scelto, o annullare. */
export type MoveAnswer = { kind: 'continue'; model: string | null } | { kind: 'cancel' };

interface MoveDecisionEntry {
	request: MoveDecisionRequest;
	/** Sessione che ha chiesto lo spostamento: se la corsia ne riprende un'altra la scheda sparisce. */
	sessionId: string;
	from: Project;
	to: Project;
	session: AgentSession;
	/** Il lavoro e' stato interrotto per spostarlo: all'arrivo riparte. */
	continueWork: boolean;
	/** Risposta attesa dal flusso. */
	answer: ((answer: MoveAnswer) => void) | null;
	/** «Annulla» arrivato mentre il flusso aspetta un blocco che si libera. */
	cancelled: boolean;
}

const decisions = new Map<string, MoveDecisionEntry>();
const decisionById = new Map<number, MoveDecisionEntry>();
let decisionSeq = 0;

/**
 * La richiesta viva per una corsia. Come per la prenotazione, la scheda vale
 * per *quella* chat: se la corsia ne ha ripresa un'altra non si mostra piu'
 * (T11-S5).
 */
export function moveDecisionFor(sessionKey: string): MoveDecisionRequest | null {
	const entry = decisions.get(sessionKey);
	if (!entry) return null;
	const current = sessionRegistry.findSessionByKey(sessionKey)?.sessionId;
	if (entry.sessionId && current !== undefined && current !== entry.sessionId) return null;
	return entry.request;
}

function openDecision(
	request: MoveDecisionRequest, from: Project, to: Project, session: AgentSession, continueWork = false
): MoveDecisionEntry {
	const entry: MoveDecisionEntry = {
		request, sessionId: session.sessionId ?? '', from, to, session, continueWork, answer: null, cancelled: false
	};
	decisions.set(request.sessionKey, entry);
	decisionById.set(request.id, entry);
	emit();
	syncTransit(entry);
	return entry;
}

function closeDecision(entry: MoveDecisionEntry): void {
	if (decisionById.get(entry.request.id) !== entry) return;
	decisionById.delete(entry.request.id);
	if (decisions.get(entry.request.sessionKey) === entry) decisions.delete(entry.request.sessionKey);
	emit();
}

function updateDecision(entry: MoveDecisionEntry, patch: Partial<MoveDecisionRequest>): void {
	entry.request = { ...entry.request, ...patch };
	emit();
	syncTransit(entry);
}

const STEP_PHASE: Record<MoveDecisionStepKey, TransitPhase> = { align: 'align', transfer: 'carry', resume: 'resume' };

/**
 * Il velo del passaggio (R-MI-81) segue la scheda: si toglie quando la scheda
 * chiede una decisione o mostra un blocco, perche' e' li' che l'utente deve
 * cliccare; mentre i passi girano mostra quello attivo.
 */
function syncTransit(entry: MoveDecisionEntry): void {
	const { request } = entry;
	const step = request.steps.find((candidate) => candidate.state === 'active');
	updateTransit(request.sessionKey, {
		held: request.phase === 'ask' || request.block !== null,
		files: request.files,
		...(step ? { phase: STEP_PHASE[step.key] } : {})
	});
}

function setMoveStep(entry: MoveDecisionEntry, key: MoveDecisionStepKey, state: MoveDecisionStep['state']): void {
	updateDecision(entry, {
		steps: entry.request.steps.map((step) => (step.key === key ? { ...step, state } : step))
	});
}

/** Aspetta la risposta dell'utente alla scheda. */
function waitForMoveAnswer(entry: MoveDecisionEntry): Promise<MoveAnswer> {
	const { promise, resolve } = Promise.withResolvers<MoveAnswer>();
	entry.answer = resolve;
	return promise;
}

/**
 * «Continua»/«Riprova» o «Annulla» dalla scheda. Se il flusso sta aspettando
 * che un blocco si liberi da solo, «Annulla attesa» interrompe l'attesa.
 */
export function answerMoveDecision(id: number, answer: MoveAnswer): void {
	const entry = decisionById.get(id);
	if (!entry) return;
	const resolve = entry.answer;
	entry.answer = null;
	if (resolve) resolve(answer);
	else if (answer.kind === 'cancel') {
		entry.cancelled = true;
		closeDecision(entry);
	}
}

/** «Annulla»/«Annulla attesa»: la stessa cosa per il flusso. */
export function cancelMoveDecision(id: number): void {
	const entry = decisionById.get(id);
	if (!entry) return;
	const key = entry.request.sessionKey;
	// La scheda puo' stare aspettando una risposta anche mentre lo
	// spostamento gira (blocco dell'allineamento) o dentro un'attesa che
	// legge `cancelled` (agente al lavoro): la risposta va alla *sua* voce
	// prima di togliere la prenotazione, altrimenti Annulla/Esc non
	// fermerebbero nulla (F11-S2, F11-S3).
	entry.cancelled = true;
	answerMoveDecision(id, { kind: 'cancel' });
	cancelMachineSwitch(key);
}

/**
 * «Interrompi e continua» (R-MI-101): ferma agente e subagenti di questa chat;
 * l'attesa gia' in corso vede la chat ferma e fa partire lo spostamento. La
 * destinazione e la chat si controllano prima: fermare il lavoro per una
 * macchina spenta o una chat non trasferibile lo lascerebbe fermo e basta.
 */
export async function interruptAndMove(id: number): Promise<void> {
	const entry = decisionById.get(id);
	if (!entry || entry.request.interrupt !== 'available') return;
	const { from, to, session } = entry;
	updateDecision(entry, { interrupt: 'stopping', interruptBlock: null });
	let failure: MoveBlock | null;
	try {
		failure = (await readMovePlan(from, to, session)).block ?? await transcriptBlock(from, to, session);
		if (entry.cancelled) return;
		// Se nel frattempo ha finito da solo non c'e' nulla da riprendere.
		if (!failure && (chatWorking(session) || session.pendingUi)) {
			// Un `/tan` fermato non riparte: la chat ferma non va spinta a continuare.
			entry.continueWork = mainWorking(session) || Boolean(session.pendingUi);
			studioLog.info('session', `spostamento verso ${entry.request.toMachine}: lavoro interrotto su richiesta`);
			await session.abort();
			if ((await session.runningSubagentIds()).length > 0) {
				failure = { reason: 'stop', machine: entry.request.fromMachine };
			}
		}
	} catch (error) {
		studioLog.warn('session', `interruzione per lo spostamento non riuscita: ${String(error)}`);
		failure = { reason: 'stop', machine: entry.request.fromMachine };
	}
	updateDecision(entry, { interrupt: failure ? 'available' : null, interruptBlock: failure });
}

/** Il transcript si puo' esportare? Stesse verifiche dell'export, senza congelare nulla. */
async function transcriptBlock(from: Project, to: Project, session: AgentSession): Promise<MoveBlock | null> {
	const targetPath = to.canonicalProjectPath ?? '';
	try {
		await invoke('session_move_export', {
			projectPath: session.cwd, session: session.sessionId, rpcId: session.client.id, checkOnly: true,
			target: {
				machine: machineTrueId(to.machineId ?? LOCAL_MACHINE), projectPath: targetPath,
				sourcePath: session.cwd, targetPath, model: null
			}
		}, { machine: from.machineId ?? LOCAL_MACHINE });
		return null;
	} catch (error) {
		return { reason: 'chat', machine: machineName(from.machineId), detail: moveErrorText(error) };
	}
}

/**
 * «Salva tutto e continua» (COM-007): salva solo i file elencati nel blocco
 * con l'editor che li ha aperti, poi fa riprovare il flusso. Un salvataggio
 * che non riesce resta nel blocco con il suo errore: lo spostamento non parte.
 */
export async function saveFilesAndContinue(id: number): Promise<void> {
	const entry = decisionById.get(id);
	const block = entry?.request.block;
	if (!entry || !block || block.reason !== 'unsaved') return;
	try {
		await saveEditorFiles(block.folder, block.files);
	} catch (error) {
		updateDecision(entry, { block: { ...block, error: moveErrorText(error) } });
		return;
	}
	answerMoveDecision(id, { kind: 'continue', model: entry.request.model?.fallback ?? null });
}

// Esiti dello spostamento che chiedono un intervento dopo (COM-008).
//
// Una finestra «OK» si chiude e il compito sparisce: qui l'esito resta nella
// chat dove e' successo, con l'azione concreta, finche' non lo si archivia.

export type MoveOutcomeTone = 'info' | 'warn' | 'error';

export interface MoveOutcomeAction {
	label: string;
	/** Eseguita dalla finestra che guida lo spostamento, anche se il clic e' altrove. */
	run?: () => void | Promise<unknown>;
	/** Eseguita dalla finestra in cui si preme: apre Git su una delle due copie. */
	local?: 'git-from' | 'git-to';
	primary?: boolean;
}

export interface MoveOutcome {
	id: number;
	/** Lo stesso caso sostituisce la riga precedente: un nuovo tentativo non ne lascia due. */
	key: string;
	tone: MoveOutcomeTone;
	title: string;
	body?: string;
	/** Errore tecnico, dietro «Mostra dettagli». */
	detail?: string;
	actions: MoveOutcomeAction[];
	/** Etichetta di chi archivia l'esito; assente: si esce solo con un'azione. */
	dismiss?: string;
	/** Copre la chat (`stage`) o sta in una fascia sopra (`strip`, predefinita). */
	surface?: 'stage' | 'strip';
	/** Lo spostamento a cui appartiene: si vede da entrambe le parti. */
	pair?: MovePair;
	/** Solo dalla parte di partenza: l'altra non risponde. */
	fromOnly?: boolean;
	/** La chat resta bloccata finche' l'esito non e' certo. */
	locks?: boolean;
	/** Cosa sta aspettando Studio. */
	waiting?: string;
}

const moveOutcomes = new Map<string, MoveOutcome[]>();
let outcomeSeq = 0;


export function moveOutcomesFor(sessionKey: string): MoveOutcome[] {
	return moveOutcomes.get(sessionKey) ?? [];
}

/** Archivia una riga d'esito. */
export function dismissMoveOutcome(sessionKey: string, id: number): void {
	const list = moveOutcomes.get(sessionKey);
	if (!list) return;
	moveOutcomes.set(sessionKey, list.filter((row) => row.id !== id));
	emit();
}

export type MoveOutcomeInput = Omit<MoveOutcome, 'id' | 'actions'> & { actions?: MoveOutcomeAction[] };

/** Scrive (o sostituisce) una riga d'esito nella chat indicata. */
export function noteMoveOutcome(sessionKey: string, outcome: MoveOutcomeInput): void {
	const list = moveOutcomes.get(sessionKey) ?? [];
	const existing = list.find((row) => row.key === outcome.key);
	const row: MoveOutcome = { id: existing?.id ?? ++outcomeSeq, actions: [], ...outcome };
	moveOutcomes.set(sessionKey, existing ? list.map((item) => (item.key === outcome.key ? row : item)) : [...list, row]);
	// La riga vive in memoria: dopo un riavvio il motivo resta solo qui.
	studioLog[outcome.tone === 'info' ? 'info' : 'warn'](
		'session', `spostamento ${outcome.key} (${sessionKey}): ${[outcome.title, outcome.body, outcome.detail].filter(Boolean).join(' — ')}`
	);
	emit();
}

/** Il problema e' sparito da solo (un nuovo tentativo riuscito): la riga va via. */
function clearMoveOutcome(sessionKey: string, ...keys: string[]): void {
	const list = moveOutcomes.get(sessionKey);
	if (!list?.some((row) => keys.includes(row.key))) return;
	moveOutcomes.set(sessionKey, list.filter((row) => !keys.includes(row.key)));
	emit();
}

/** Uno spostamento come lo vedono le finestre: richiesta, esito o arrivo. */
export interface LiveMove extends MovePair {
	id: string;
	/** Corsia locale a cui e' agganciato. */
	key: string;
	request?: MoveDecisionRequest;
	outcome?: MoveOutcome;
	arrived?: { count: number; undo: number | null };
}

export function liveMoves(): LiveMove[] {
	const list: LiveMove[] = [];
	for (const [key, entry] of decisions) {
		const request = moveDecisionFor(key);
		if (request) {
			list.push({
				id: `d${request.id}`, key, from: entry.from, to: entry.to,
				toLane: MAIN_LANE_ID, sessionId: entry.sessionId, request
			});
		}
	}
	for (const [key, rows] of moveOutcomes) {
		for (const outcome of rows) if (outcome.pair) list.push({ id: `o${outcome.id}`, key, ...outcome.pair, outcome });
	}
	for (const [key, arrival] of arrivals) {
		const notice = machineSwitchNotice(key);
		list.push({
			id: `a${arrival.id}`, key, ...arrival.pair,
			arrived: { count: arrival.count, undo: notice?.kind === 'moved' ? notice.id : null }
		});
	}
	return list;
}


// Chi occupa davvero una cartella (D1, D2).

/**
 * Una copia e' occupata solo se un agente ci sta lavorando o aspetta una
 * risposta in quella cartella, se l'editor ha li' file non salvati: la sola
 * presenza di una sessione remota non conta (D1), e i file sporchi di un
 * altro progetto nemmeno (D2, R-MI-57).
 */
function folderState(copy: Project, folder: string): CopyOccupation {
	let working: string | null = null;
	let question: string | null = null;
	const unsaved: string[] = [];
	// I file non salvati li conosce solo la finestra che li ha aperti.
	if ((copy.machineId ?? LOCAL_MACHINE) === LOCAL_MACHINE) {
		for (const dirty of getDirtyEditorPaths()) {
			// `getDirtyEditorPaths` elenca le cartelle dei progetti con buffer
			// sporchi: il blocco mostra i file, non la cartella (COM-007).
			if (samePathLoose(dirty, folder)) unsaved.push(...getDirtyFilesForProject(dirty));
		}
	}
	const lanes: Array<AgentLaneLike> = [copy.lane, ...laneStore.lanesFor(copy.id)];
	for (const lane of lanes) {
		if (lane.status === 'archived' || lane.status === 'closed') continue;
		if (!lane.workspacePath || !samePathLoose(lane.workspacePath, folder)) continue;
		// `laneAgentState` conta il lavoro vero, anche quando arriva da
		// un'altra macchina; `laneBusyRemotely` conterebbe anche una surface
		// aperta e ferma, che non occupa nulla (D1).
		const state = laneOrchestrator.laneAgentState(copy, lane.laneId);
		if (state === 'working') working ??= folder;
		else if (state === 'attention') question ??= folder;
	}
	// Sessioni senza una corsia corrispondente (la principale prima che il
	// registro delle corsie la conosca).
	for (const session of sessionRegistry.getSessionsForProject(copy.id)) {
		if (!samePathLoose(session.cwd, folder)) continue;
		if (session.pendingUi) question ??= folder;
		else if (session.isStreaming || session.agentState === 'working') working ??= folder;
	}
	return { machine: machineName(copy.machineId), working, question, unsaved };
}

type AgentLaneLike = Project['lane'] | LaneRecord;

/** Questa chat non ha ancora nulla da spostare: nessuna voce di conversazione. */
function isEmptyChat(session: AgentSession | undefined): boolean {
	if (!session || !session.sessionId) return true;
	return !session.entries.some((entry) => entry.kind === 'user' || entry.kind === 'assistant' || entry.kind === 'tool');
}

/** Una corsia viaggia come branch nuova: sulla destinazione non c'e' lavoro da rispettare. */
function isLaneMove(from: Project): boolean {
	return from.lane.laneId !== MAIN_LANE_ID && Boolean(from.lane.branch);
}

/**
 * Questa chat lavora ancora. `backgroundPending` copre i subagenti rimasti
 * attivi dopo che il principale ha ceduto il turno: scrivono nella cartella,
 * e a meta' lavoro non si sposta nulla.
 */
function chatWorking(session: AgentSession): boolean {
	return mainWorking(session) || session.parallelRunning;
}

/** Il turno principale, senza i lavori `/tan`: solo lui riprende da solo all'arrivo. */
function mainWorking(session: AgentSession): boolean {
	return session.isStreaming || session.agentState === 'working' || session.settle.running || session.backgroundPending;
}

function decision(from: Project, to: Project, session: AgentSession) {
	return decideSwitch({
		empty: false,
		working: chatWorking(session),
		question: Boolean(session.pendingUi),
		from: folderState(from, session.cwd),
		// Una corsia arriva come branch nuova: la' non c'e' lavoro da rispettare.
		to: isLaneMove(from)
			? { machine: machineName(to.machineId), working: null, question: null, unsaved: [] }
			: folderState(to, to.canonicalProjectPath ?? ''),
		conflict: null
	});
}

/**
 * Cosa impedisce davvero il cambio verso `to`: `null` se si puo' fare adesso o
 * prenotare a fine turno. E' la stessa regola dell'indicatore sotto il
 * composer e del flusso vero, cosi' i due non divergono.
 */
export function switchBlock(from: Project, to: Project, session: AgentSession | undefined): SwitchBlocked | null {
	if (!from.canonicalProjectPath || !to.canonicalProjectPath || from.lane.kind === 'lab') return null;
	if (!session || isEmptyChat(session)) return null;
	const result = decision(from, to, session);
	return isBlocked(result) ? result : null;
}

/** Il messaggio di un blocco: dice cosa impedisce il cambio e dove. */
export function switchBlockText(block: SwitchBlocked): string {
	const files = block.files.join(', ');
	switch (block.blocked) {
		case 'agent': return m.session_switch_blocked_agent({ machine: block.machine, folder: files });
		case 'question': return m.session_switch_blocked_question({ machine: block.machine, folder: files });
		case 'unsaved': return m.session_switch_blocked_unsaved({ machine: block.machine, files });
		case 'conflict': return m.session_switch_blocked_conflict({ machine: block.machine, files });
	}
}

// Allineamento delle copie (R-MI-61, R-MI-62).

function localBusy(copy: Project): string[] {
	return (copy.machineId ?? LOCAL_MACHINE) === LOCAL_MACHINE ? busyPaths(copy) : [];
}

async function headOf(projectPath: string, machine: string): Promise<string | null> {
	return (await invoke<{ hash: string } | null>('git_last_commit', { projectPath }, { machine }))?.hash ?? null;
}

/** Tentativi quando la stessa cartella ha gia' un giro in corso. */
const GUARD_RETRIES = 10;
const GUARD_WAIT_MS = 500;

/**
 * `copy_sync` sulla copia di `machine`. Il giro periodico della finestra puo'
 * tenere la stessa cartella proprio in quel momento: il backend non fallisce,
 * risponde `skipped: "busy"` (S2-06). Non e' un disallineamento, si aspetta
 * che finisca e si riprova.
 */
async function syncCopy(machine: string, args: Record<string, unknown>): Promise<CopySyncReport> {
	for (let attempt = 0; ; attempt++) {
		const report = await invoke<CopySyncReport>('copy_sync', args, { machine });
		if (report.skipped !== 'busy' || attempt >= GUARD_RETRIES) return report;
		await sleep(GUARD_WAIT_MS);
	}
}

/**
 * Porta le due copie sullo stesso commit, ognuna tirando dall'altra, e guarda
 * il risultato. Se una parte ha unito da sola (R-MI-61) fa un giro in piu',
 * perche' l'altra e' rimasta indietro di quel commit. Non si aspetta mai
 * l'unione altrui: chi e' libero unisce.
 */
async function alignCopies(from: Project, to: Project, fromPath: string, toPath: string): Promise<SettledVerdict> {
	const source = from.machineId ?? LOCAL_MACHINE;
	const destination = to.machineId ?? LOCAL_MACHINE;
	const round = async (): Promise<AlignVerdict> => {
		const toReport = await syncCopy(destination, {
			projectPath: toPath, machine: machineTrueId(source), peerPath: fromPath, busyPaths: localBusy(to)
		});
		const fromReport = await syncCopy(source, {
			projectPath: fromPath, machine: machineTrueId(destination), peerPath: toPath, busyPaths: localBusy(from)
		});
		return alignVerdict({
			from: { machine: machineName(source), head: await headOf(fromPath, source), branches: fromReport.branches },
			to: { machine: machineName(destination), head: await headOf(toPath, destination), branches: toReport.branches },
			merged: toReport.branches.some((branch) => branch.state === 'merged')
				|| fromReport.branches.some((branch) => branch.state === 'merged')
		});
	};
	// Un'unione appena fatta (R-MI-61) lascia l'altra copia indietro di quel
	// commit: il contratto prevede un giro in piu', non un'attesa infinita.
	return alignUntilSettled(round);
}

/**
 * L'esito dell'allineamento come blocco della scheda; `null` se si puo'
 * procedere. Il conflitto porta l'azione che lo risolve (aprire Git sulla
 * copia dove git non ha unito), il resto la frase del backend.
 */
function alignBlock(verdict: SettledVerdict, to: Project): MoveBlock | null {
	if (verdict === 'aligned') return null;
	if (verdict.blocked === 'conflict') {
		return { reason: 'conflict', machine: verdict.machine, files: verdict.files, projectId: to.id };
	}
	if (verdict.blocked === 'pending') return { reason: 'align', machine: verdict.machine, detail: verdict.detail };
	return { reason: 'align', machine: machineName(to.machineId), detail: m.session_move_commit() };
}

// Dalla regola pura alla scheda (COM-005, COM-007).

/**
 * Quale copia nomina un blocco. Con lo stesso nome su entrambe (due copie
 * della stessa macchina) conta dove il lavoro c'e' davvero, con lo stesso
 * ordine di `decideSwitch`: prima la partenza.
 */
function blockSide(state: SwitchBlocked, from: Project, to: Project, session: AgentSession): 'from' | 'to' {
	if (state.machine !== machineName(to.machineId)) return 'from';
	if (state.machine !== machineName(from.machineId)) return 'to';
	const here = folderState(from, session.cwd);
	if (state.blocked === 'agent') return here.working ? 'from' : 'to';
	if (state.blocked === 'question') return here.question ? 'from' : 'to';
	return here.unsaved.length > 0 ? 'from' : 'to';
}

/**
 * Il blocco come dato per la scheda: motivo, dove, e i file che servono
 * all'azione che lo risolve. Le frasi le compone la scheda, cosi' il flusso
 * resta senza testi.
 */
function blockedCard(state: SwitchBlocked, from: Project, to: Project, session: AgentSession): MoveBlock {
	const side = blockSide(state, from, to, session);
	const copy = side === 'from' ? from : to;
	const folder = side === 'from' ? session.cwd : to.canonicalProjectPath ?? '';
	switch (state.blocked) {
		case 'agent':
		case 'question':
			return { reason: state.blocked, machine: state.machine, detail: state.files[0] ?? folder };
		case 'unsaved': {
			// La cartella giusta e' quella registrata dall'editor, che puo'
			// differire dalla radice del progetto (corsia con worktree).
			const dirty = getDirtyEditorPaths().find((path) => samePathLoose(path, folder)) ?? folder;
			return { reason: 'unsaved', machine: state.machine, files: state.files, projectId: copy.id, folder: dirty };
		}
		case 'conflict':
			return { reason: 'conflict', machine: state.machine, files: state.files, projectId: copy.id };
	}
}

interface MovePlanRead {
	/** File modificati che viaggiano; zero quando non si sa o non ce ne sono. */
	files: number;
	/** Modello chiesto assente: predefinito e alternative della destinazione. */
	model: MoveDecisionRequest['model'];
	/** Macchina non raggiungibile o modello mancante senza predefinito. */
	block: MoveBlock | null;
}

/** Preventivo delle modifiche: non ferma la scheda, se non si sa si tace il numero. */
async function filesInFlight(from: Project, session: AgentSession): Promise<number> {
	const source = from.machineId ?? LOCAL_MACHINE;
	try {
		return (await invoke<{ files: number }>('copy_wip_estimate', { projectPath: session.cwd }, { machine: source })).files;
	} catch {
		return 0;
	}
}

/**
 * Cosa sa la scheda prima di chiedere: quanti file viaggiano, se il modello
 * della sessione esiste sulla destinazione e con quale sostituto, se la
 * destinazione risponde. Un collegamento caduto e' un blocco della scheda,
 * non un errore da finestra (COM-007).
 */
async function readMovePlan(from: Project, to: Project, session: AgentSession): Promise<MovePlanRead> {
	const destination = to.machineId ?? LOCAL_MACHINE;
	const toMachine = machineName(to.machineId);
	await modelSettingsStore.ensureMachineModels(destination);
	// La copia in cache dei modelli non prova che la macchina risponda.
	const offline = Boolean(to.machineId && linkStore.machineFor(to.machineId)?.online === false);
	const config = modelSettingsStore.configFor(destination);
	const requestedModel = session.model ? `${session.model.provider}/${session.model.id}` : '';
	const known = modelSettingsStore.knownSelectorsFor(destination);
	const fallback = config?.modelRoles.default ?? '';
	const missing = Boolean(requestedModel && !known.has(requestedModel));
	const model = missing && fallback ? { requested: requestedModel, fallback, choices: [...known].sort() } : null;
	const block: MoveBlock | null = !config || offline
		? { reason: 'offline', machine: toMachine }
		: missing && !fallback
			? { reason: 'model', machine: toMachine, model: requestedModel }
			: null;
	return { files: await filesInFlight(from, session), model, block };
}

// ---------------------------------------------------------------------------
// Spostamento.
// ---------------------------------------------------------------------------

const IDLE_POLL_MS = 800;

/**
 * Aspetta che il turno finisca davvero: lo streaming (con l'attesa che la
 * sessione gia' offre) e poi l'eventuale domanda rimasta aperta, che non ha
 * un turno da attendere e va ricontrollata a intervalli.
 */
async function waitForTurnEnd(session: AgentSession, entry: MoveDecisionEntry, cancelled: () => boolean): Promise<boolean> {
	while (!cancelled()) {
		// Durante un'interruzione il principale risulta fermo prima dei suoi
		// subagenti: si aspetta che siano fermi tutti.
		if (entry.request.interrupt !== 'stopping' && !session.isStreaming && !session.pendingUi && !session.isCompacting
			&& !session.settle.running && !session.backgroundPending && !session.parallelRunning) return true;
		if (session.isStreaming) {
			await session.waitForIdle(60_000);
			continue;
		}
		const { promise, resolve } = Promise.withResolvers<void>();
		setTimeout(resolve, IDLE_POLL_MS);
		await promise;
	}
	return false;
}

/** Tutti gli avvisi sotto il composer scadono: uno prenotato che resta li'
 *  dopo che lo spostamento e' partito mostra un «Annulla» che non fa piu'
 *  nulla (S3-19). La scadenza si cancella con `clearNotice`. */
const NOTICE_TTL_MS = 30_000;

function notifyMoved(sessionKey: string, count: number, payload: MovedPayload): void {
	// «Portate N modifiche da M» (R-MI-63). Senza modifiche non c'e' nulla da
	// annullare e nessun avviso da mostrare.
	if (count === 0) return;
	const id = ++noticeSeq;
	movedPayloads.set(id, payload);
	setNotice(sessionKey, { id, kind: 'moved', machine: machineName(payload.fromMachine), count });
}

/** Chat appena arrivate: la riga in chat dura quanto «Riporta indietro i file». */
const arrivals = new Map<string, { id: number; pair: MovePair; count: number }>();

function noteArrival(key: string, pair: MovePair, count: number): void {
	const id = ++noticeSeq;
	arrivals.set(key, { id, pair, count });
	setTimeout(() => {
		if (arrivals.get(key)?.id !== id) return;
		arrivals.delete(key);
		emit();
	}, NOTICE_TTL_MS);
	emit();
}

/**
 * La copia di `machine` che contiene `path`: la radice del progetto oppure il
 * worktree di una sua corsia (F11-S4). Il solo percorso non basta: due
 * macchine possono avere la stessa cartella, e l'occupazione da guardare e'
 * quella della macchina che ha ricevuto le modifiche.
 */
function copyAt(path: string, machine: string | undefined): Project | null {
	const wanted = machine ?? LOCAL_MACHINE;
	for (const copy of projectStore.projects) {
		if ((copy.machineId ?? LOCAL_MACHINE) !== wanted) continue;
		if (samePathLoose(copy.canonicalProjectPath, path)) return copy;
		if (laneStore.lanesFor(copy.id).some((lane) => samePathLoose(lane.workspacePath, path))) return copy;
	}
	return null;
}

/** «Annulla» sull'avviso: le modifiche tornano sulla copia di partenza (R-MI-63). */
export async function undoMovedChanges(sessionKey: string, id: number): Promise<void> {
	const payload = movedPayloads.get(id);
	if (!payload) return;
	// Cartelle occupate delle due copie, se sono di questa macchina: le
	// conosce solo la finestra che le possiede. La destinazione conta quanto la
	// partenza: entro i 30 s dell'avviso l'utente puo' aver scritto li' e
	// l'agente puo' starci lavorando, e «Annulla» porterebbe via le sue
	// modifiche fresche mentre gira (R-MI-28).
	const forward = copyAt(payload.toPath, payload.toMachine);
	const destination = forward ? folderState(forward, payload.toPath) : null;
	if (destination && (destination.working || destination.question || destination.unsaved.length > 0)) {
		// L'avviso resta: quando la destinazione si libera l'utente puo' ancora
		// riportare indietro le modifiche da li'. L'esito e' una riga, non una
		// finestra che si chiude (COM-008).
		noteMoveOutcome(sessionKey, {
			key: 'undo-busy',
			tone: 'info',
			title: m.move_outcome_busy_title({ machine: machineName(payload.toMachine) }),
			body: m.copies_move_busy({ from: machineName(payload.toMachine) })
		});
		return;
	}
	movedPayloads.delete(id);
	await bringChangesBack(sessionKey, id, payload);
}

/** Il ritorno delle modifiche, riprovabile dalla riga d'esito. */
async function bringChangesBack(sessionKey: string, id: number, payload: MovedPayload): Promise<void> {
	const back = copyAt(payload.fromPath, payload.fromMachine);
	try {
		await moveChangesBetween({
			fromPath: payload.toPath, toPath: payload.fromPath,
			fromMachine: payload.toMachine, toMachine: payload.fromMachine,
			busyPaths: back ? localBusy(back) : []
		});
		clearMoveOutcome(sessionKey, 'undo-busy', 'undo-failed');
		setNotice(sessionKey, { id, kind: 'moved-back', machine: machineName(payload.fromMachine), count: 0 });
	} catch (error) {
		clearNotice(sessionKey, id);
		noteMoveOutcome(sessionKey, {
			key: 'undo-failed',
			tone: 'error',
			title: m.move_outcome_undo_failed_title(),
			body: m.copies_move_failed({ from: machineName(payload.fromMachine), error: String(error) }),
			actions: [{ label: m.move_outcome_retry(), run: () => bringChangesBack(sessionKey, id, payload), primary: true }]
		});
	}
}

/**
 * Le modifiche seguono il cambio (R-MI-63): niente domanda, l'arrivo riceve
 * prima i commit e poi l'istantanea, la partenza si pulisce solo dopo. Per una
 * corsia (`sync` falso) la branch dell'arrivo è già sul commit giusto.
 */
async function carryChanges(
	from: Project, to: Project, fromPath: string, toPath: string, commit: string, sync = true
): Promise<number> {
	const transfer: WipMove = {
		fromPath, toPath,
		fromMachine: from.machineId, toMachine: to.machineId,
		busyPaths: localBusy(to)
	};
	const snapshot = await snapshotChanges(transfer, commit);
	if (!snapshot) return 0;
	await receiveChanges(transfer, snapshot, sync);
	await finishChanges(transfer, snapshot);
	return snapshot.files;
}

/**
 * Marker interno di un rifiuto *certo* dell'import: la destinazione non ha
 * scritto nulla, quindi la partenza può tornare scrivibile. Un errore senza
 * marker è un esito incerto (collegamento caduto, scrittura interrotta): la
 * partenza resta protetta e si riprende dallo stesso trasferimento (S11-S2).
 */
const MOVE_REFUSED = 'session-move-refused:';

/** Testo mostrabile di un errore di spostamento, senza il marker interno. */
export function moveErrorText(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error);
	const index = text.indexOf(MOVE_REFUSED);
	if (index < 0) return text;
	return (text.slice(0, index) + text.slice(index + MOVE_REFUSED.length)).trim();
}

/** Rifiuto certo dell'import: nulla è arrivato alla destinazione. */
class RefusedTransfer extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RefusedTransfer';
	}
}

function refusalOf(error: unknown): RefusedTransfer | null {
	const text = error instanceof Error ? error.message : String(error);
	return text.includes(MOVE_REFUSED) ? new RefusedTransfer(moveErrorText(text)) : null;
}

/** Pause fra i tentativi dell'import, quando il collegamento vacilla. */
const IMPORT_RETRY_DELAYS_MS = [1_000, 3_000];

interface ImportReport {
	reused: boolean;
	version: string;
}

/** Dati della partenza che la destinazione verifica (S3). */
export interface MoveManifest {
	/** Radice nominata dall'intestazione del JSONL (il file non si riscrive). */
	originPath: string;
	/** Identita' del trasferimento: la stessa in ogni nuovo tentativo. */
	transferId: string;
}

const NO_MANIFEST: MoveManifest = { originPath: '', transferId: '' };

/**
 * Origine verificata e identità del trasferimento di una partenza (S3).
 *
 * `session_move_export` è instradato e la sua risposta resta il transcript,
 * come per una macchina con Studio precedente: questi due dati arrivano da
 * `session_move_manifest`, un comando **locale** (non instradato), quindi lo si
 * legge solo quando la partenza è questa macchina. Se non c'è — partenza
 * remota o comando assente — si prosegue senza: la destinazione ricade sul
 * comportamento di prima.
 */
export async function sessionMoveManifest(
	machine: string | undefined, projectPath: string, sessionId: string
): Promise<MoveManifest> {
	if ((machine ?? LOCAL_MACHINE) !== LOCAL_MACHINE) return NO_MANIFEST;
	try {
		const manifest = await localInvoke<MoveManifest>('session_move_manifest', { projectPath, session: sessionId });
		return { originPath: manifest?.originPath ?? '', transferId: manifest?.transferId ?? '' };
	} catch {
		return NO_MANIFEST;
	}
}

/**
 * Importa il transcript nella copia di arrivo. Un nuovo tentativo rimanda lo
 * *stesso* transcript — quindi la stessa versione — mai uno riletto da un'altra
 * parte: sotto la guardia di apertura il backend riusa un import solo se la
 * versione coincide e non sovrascrive due storie divergenti (S11-S2). Un
 * rifiuto certo si ferma subito; un errore di trasporto si ritenta con il
 * medesimo payload, così un import già avvenuto converge invece di duplicare.
 *
 * `origin` e `transferId` arrivano dall'export della partenza (S3): il primo
 * è la radice dell'intestazione, che la destinazione accetta solo se coincide;
 * il secondo le fa riconoscere un nuovo tentativo dello stesso trasferimento.
 * Un peer più vecchio non li manda e vale il comportamento di prima.
 */
async function importTranscript(
	machine: string,
	projectPath: string,
	sourcePath: string,
	sessionId: string,
	transcript: string,
	origin: string,
	transferId: string
): Promise<ImportReport> {
	let lastError: unknown;
	// Un `BackendRouteError` nasce prima dell'invio (macchina spenta o non
	// compatibile): se *nessun* tentativo è partito davvero, la destinazione
	// non ha nulla e l'esito è un rifiuto certo, non un'incertezza che
	// lascerebbe la partenza in sola lettura per sempre (T11-S4).
	let sent = false;
	for (let attempt = 0; attempt <= IMPORT_RETRY_DELAYS_MS.length; attempt++) {
		try {
			return await invoke<ImportReport>('session_move_import', {
				projectPath, sourcePath, session: sessionId, transcript, origin, transferId
			}, { machine });
		} catch (error) {
			lastError = error;
			const refused = refusalOf(error);
			if (refused) throw refused;
			if (!(error instanceof BackendRouteError)) sent = true;
			const wait = IMPORT_RETRY_DELAYS_MS[attempt];
			if (wait === undefined) break;
			await sleep(wait);
		}
	}
	if (!sent) throw new RefusedTransfer(routeErrorText(lastError));
	throw lastError;
}

/**
 * Chat arrivate e non ancora riaperte. Un nuovo tentativo le riapre e basta:
 * la partenza e' gia' congelata e un secondo export fallirebbe (R-MI-101).
 */
const arrivedMoves = new Map<string, { to: ProjectId; result: SessionMoveResume }>();

/**
 * Riapre una chat gia' arrivata. Se non riesce resta li' e si riprova senza un
 * secondo export (S11-S2): la riga vive nella chat di arrivo, dove la sessione
 * non ha ripreso (COM-008).
 */
async function openArrived(
	pair: MovePair,
	result: SessionMoveResume,
	resume: (result: SessionMoveResume) => Promise<void>,
	/** Riporta chat e modifiche alla partenza. */
	back?: () => Promise<void>
): Promise<boolean> {
	const key = arrivalLaneKey(pair.to, result.lane);
	const machine = machineName(pair.to.machineId);
	try {
		await resume(result);
	} catch (error) {
		noteMoveOutcome(key, {
			key: 'move-resume-failed',
			tone: 'error',
			surface: 'stage',
			pair,
			title: m.move_outcome_resume_title(),
			body: m.move_outcome_resume_body({ machine }),
			detail: moveErrorText(error),
			actions: [
				{ label: m.move_outcome_reopen(), run: () => openArrived(pair, result, resume, back), primary: true },
				...(back ? [{ label: m.move_outcome_bring_back({ machine: machineName(pair.from.machineId) }), run: back }] : [])
			]
		});
		return false;
	}
	arrivedMoves.delete(result.sessionId);
	clearMoveOutcome(key, 'move-resume-failed');
	return true;
}

interface MoveRun {
	entry: MoveDecisionEntry;
	from: Project;
	to: Project;
	session: AgentSession;
	resume: (result: SessionMoveResume) => Promise<void>;
	/** Modello scelto nella scheda: il sostituto sulla destinazione, o `null`. */
	model: string | null;
}

function cancelledMove(entry: MoveDecisionEntry): SwitchResult {
	closeDecision(entry);
	return 'cancelled';
}

/** Aspetta che un blocco che si libera da solo sparisca; `false` se si annulla. */
async function waitUntilFree(entry: MoveDecisionEntry, free: () => boolean): Promise<boolean> {
	for (;;) {
		if (entry.cancelled) return false;
		if (free()) return true;
		await sleep(IDLE_POLL_MS);
	}
}

/**
 * Aspetta che la strada sia libera. L'agente al lavoro e la domanda in attesa
 * si aspettano e poi lo spostamento parte da solo («Annulla attesa»); gli
 * altri blocchi restano nella scheda con l'azione che li risolve.
 * `null` quando si puo' procedere, altrimenti l'esito da restituire.
 */
async function waitUnblocked(run: MoveRun): Promise<SwitchResult | null> {
	const { entry, from, to, session } = run;
	for (;;) {
		if (entry.cancelled) return 'cancelled';
		const state = decision(from, to, session);
		if (state === 'move') {
			updateDecision(entry, { block: null, waitingSince: null, interrupt: null });
			return null;
		}
		// `defer`: e' ripartita proprio questa chat, per esempio per il
		// risultato di un subagente arrivato dopo la decisione.
		const own = !isBlocked(state);
		const block = own ? ownBlock(from, session) : blockedCard(state, from, to, session);
		const waits = block.reason === 'agent' || block.reason === 'question';
		updateDecision(entry, { block, waitingSince: waits ? Date.now() : null, interrupt: own ? 'available' : null });
		if (waits) {
			if (!await waitUntilFree(entry, () => entry.request.interrupt !== 'stopping' && decision(from, to, session) === 'move')) return 'cancelled';
			continue;
		}
		const answer = await waitForMoveAnswer(entry);
		if (answer.kind === 'cancel') return 'cancelled';
		run.model = answer.model ?? run.model;
	}
}

/** Il blocco di una chat che lavora o aspetta una risposta lei stessa. */
function ownBlock(from: Project, session: AgentSession): MoveBlock {
	return { reason: session.pendingUi ? 'question' : 'agent', machine: machineName(from.machineId), detail: session.cwd };
}

/**
 * Lo spostamento vero, dopo la decisione. I passi (allinea, trasferisce,
 * riapre) si vedono nella scheda; gli esiti che chiedono un intervento dopo
 * diventano righe nel transcript della chat dove sono successi (COM-008).
 */
async function runMove(run: MoveRun): Promise<SwitchResult> {
	const { entry, from, to, session, resume } = run;
	const sessionId = session.sessionId;
	const rpcId = session.client.id;
	if (!sessionId) return 'blocked';
	// La protezione e' per corsia, non per sessione (S3-17).
	const laneKey = laneSessionKey(from.id, from.lane.laneId);
	if (running.has(laneKey)) {
		// Una seconda richiesta mentre il primo spostamento gira non ne apre
		// un'altra: la scheda appena creata si chiude e resta quella dei passi
		// (F11-S2).
		closeDecision(entry);
		return 'pending';
	}
	running.add(laneKey);
	// Lo spostamento prenotato parte da solo a fine turno, senza un clic che
	// abbia aperto il velo: in quel caso il velo lo apre e lo chiude lui.
	let transit: TransitTicket | null = null;
	// Gli esiti senza spostamento restano nella chat di partenza: e' li' che
	// l'utente e' rimasto (COM-008).
	const originKey = entry.request.sessionKey;
	const pair: MovePair = { from, to, toLane: MAIN_LANE_ID, sessionId };
	const retry = () => retryMoveAction(from, to, session, resume, entry.continueWork);
	/** Lo spostamento non e' avvenuto: chat e file sono dove erano. */
	const noteFailed = (error: unknown): void => noteMoveOutcome(originKey, {
		key: 'move-failed',
		tone: 'error',
		surface: 'stage',
		pair,
		title: m.move_outcome_failed_title({ machine: machineName(from.machineId) }),
		body: m.move_outcome_failed_body(),
		detail: moveErrorText(error),
		dismiss: m.move_outcome_stay(),
		actions: [retry()]
	});
	try {
		const source = from.machineId ?? LOCAL_MACHINE;
		const destination = to.machineId ?? LOCAL_MACHINE;
		const sourcePath = session.cwd;
		let targetPath: string = to.canonicalProjectPath ?? '';
		const laneMove = isLaneMove(from);
		// 1. Blocchi locali (agente, domanda, file non salvati, conflitto):
		// prima si liberano o si risolvono, poi si tocca qualcosa.
		if (await waitUnblocked(run)) return 'cancelled';
		transit = beginTransit(originKey, entry.request.fromMachine, entry.request.toMachine);
		// 2. I passi si vedono nella scheda al posto del composer.
		updateDecision(entry, {
			block: null,
			waitingSince: null,
			phase: 'running',
			startedAt: Date.now(),
			steps: laneMove
				? [{ key: 'transfer', state: 'pending' }, { key: 'resume', state: 'pending' }]
				: [{ key: 'align', state: 'active' }, { key: 'transfer', state: 'pending' }, { key: 'resume', state: 'pending' }]
		});
		// R-MI-62: si allinea prima di trasportare. Un conflitto vero resta
		// nella scheda con l'azione che lo risolve; «Riprova» rigira il giro.
		if (!laneMove) {
			for (;;) {
				const aligned = await alignCopies(from, to, sourcePath, targetPath);
				if (entry.cancelled) return 'cancelled';
				const block = alignBlock(aligned, to);
				if (!block) break;
				setMoveStep(entry, 'align', 'failed');
				updateDecision(entry, { block });
				const answer = await waitForMoveAnswer(entry);
				if (answer.kind === 'cancel') return 'cancelled';
				if (answer.model) run.model = answer.model;
				setMoveStep(entry, 'align', 'active');
				updateDecision(entry, { block: null });
			}
			setMoveStep(entry, 'align', 'done');
		}
		// Fra la decisione e il trasferimento l'agente puo' essere ripartito.
		if (await waitUnblocked(run)) return 'cancelled';
		const model = run.model;
		const commit = await headOf(sourcePath, source);
		if (!commit) throw new Error(m.session_move_commit());
		let targetLane = MAIN_LANE_ID as LaneId;
		if (laneMove) {
			const branch = await invoke<string>('copy_receive_lane_branch', {
				projectPath: targetPath, peerPath: from.canonicalProjectPath, machine: machineTrueId(source),
				branch: from.lane.branch, commit, session: sessionId
			}, { machine: destination });
			const existing = laneStore.lanesFor(to.id as ProjectId)
				.find((lane) => lane.branch === branch && lane.status !== 'archived' && lane.status !== 'closed');
			const lane = existing ?? await laneOrchestrator.openBranchLane(to, { branch, kind: 'local', surface: 'gui', activate: false });
			if (!lane.workspacePath) throw new Error(m.session_move_commit());
			targetLane = lane.laneId;
			targetPath = lane.workspacePath;
			pair.toLane = targetLane;
		}
		const target = { machine: machineTrueId(destination), projectPath: to.canonicalProjectPath ?? '', sourcePath, targetPath, model };
		// R-MI-62: l'export si prevalidationa prima di toccare le modifiche. Un
		// transcript oltre i 12 MB (chat con immagini) faceva fallire l'export
		// dopo il trasporto: il lavoro restava sull'altra macchina e la chat no,
		// senza avviso ne' annulla. La stessa verifica (dimensione e
		// appartenenza al workspace) gira senza congelare nulla.
		await invoke('session_move_export', {
			projectPath: sourcePath, session: sessionId, rpcId, target, checkOnly: true
		}, { machine: source });
		// R-MI-63: le modifiche seguono senza domande; l'istantanea deve partire
		// dal commit che l'arrivo ricevera'. Se il trasferimento non riesce ci si
		// ferma qui: la partenza ha ancora le sue modifiche e spostare la chat
		// le lascerebbe indietro.
		let carried = 0;
		setMoveStep(entry, 'transfer', 'active');
		try {
			carried = await carryChanges(from, to, sourcePath, targetPath, commit, !laneMove);
			setMoveStep(entry, 'transfer', 'done');
		} catch (error) {
			// Arrivate ma non ripulite alla partenza: il lavoro e' gia'
			// sull'arrivo, quindi si passa li' e si dice cosa resta da fare.
			if (!(error instanceof MoveNotFinishedError)) {
				setMoveStep(entry, 'transfer', 'failed');
				noteFailed(error);
				return 'blocked';
			}
			setMoveStep(entry, 'transfer', 'done');
			// Le modifiche sono su entrambe le copie: la riga resta nella chat
			// di arrivo, dove l'utente prosegue, con Git della partenza (COM-008).
			noteMoveOutcome(arrivalLaneKey(to, targetLane), {
				key: 'move-unfinished',
				tone: 'warn',
				pair,
				title: m.move_outcome_unfinished_title(),
				body: m.copies_move_unfinished({ from: machineName(source), to: machineName(destination) }),
				detail: error.message,
				dismiss: m.move_outcome_leave(),
				actions: [{ label: m.move_outcome_open_git({ machine: machineName(source) }), local: 'git-from', primary: true }]
			});
		}
		// La chat resta qui se lo spostamento non e' avvenuto: il marker
		// `.moved` scritto dall'export renderebbe questa sessione di sola
		// lettura, e l'utente non potrebbe riprenderla (R-MI-62). Si toglie, e
		// solo se nomina davvero questo arrivo; le modifiche gia' arrivate
		// tornano indietro con lo stesso procedimento. Se anche il ritorno
		// fallisce si dice dove sono finite.
		const unwind = async (error: unknown): Promise<void> => {
			try {
				await invoke('session_move_export', {
					projectPath: sourcePath, session: sessionId, rpcId, target, clearMarker: true
				}, { machine: source });
			} catch {
				// Un marker rimasto si vede come «di sola lettura qui»: la riga
				// del fallimento resta la cosa importante.
			}
			// L'export aveva chiuso omp: la chat rimasta qui si riapre da sola.
			if (session.client.id === null) {
				void session.reopen(sessionId).catch((failure) => studioLog.warn('session', `riapertura dopo lo spostamento non riuscita: ${String(failure)}`));
			}
			if (carried === 0) {
				noteFailed(error);
				return;
			}
			let rolledBack = false;
			try {
				await moveChangesBetween({
					fromPath: targetPath, toPath: sourcePath,
					fromMachine: to.machineId, toMachine: from.machineId,
					busyPaths: localBusy(from)
				});
				rolledBack = true;
			} catch {
				// La riga sotto dice cosa fare: le modifiche restano sull'arrivo.
			}
			noteMoveOutcome(originKey, rolledBack
				? {
					key: 'move-rolled-back',
					tone: 'error',
					surface: 'stage',
					pair,
					title: m.move_outcome_failed_title({ machine: machineName(source) }),
					body: m.copies_move_rolled_back({ machine: machineName(source) }),
					detail: moveErrorText(error),
					dismiss: m.move_outcome_stay(),
					actions: [retry()]
				}
				: {
					key: 'move-stranded',
					tone: 'error',
					surface: 'stage',
					pair,
					title: m.move_outcome_failed_title({ machine: machineName(source) }),
					body: m.copies_move_stranded({ machine: machineName(destination) }),
					detail: moveErrorText(error),
					dismiss: m.move_outcome_stay(),
					actions: [
						{ label: m.move_outcome_open_git({ machine: machineName(destination) }), local: 'git-to', primary: true },
						{ ...retry(), primary: false }
					]
				});
		};
		// La partenza si congela e consegna il transcript: da qui in poi resta
		// protetta finché la destinazione non conferma (S11-S2).
		let transcript: string;
		try {
			transcript = await invoke<string>('session_move_export', { projectPath: sourcePath, session: sessionId, rpcId, target }, { machine: source });
		} catch (error) {
			await unwind(error);
			return 'blocked';
		}
		// L'origine e l'identità del trasferimento le verifica la destinazione
		// (S3); il manifest è locale, quindi c'è solo se la partenza è qui.
		const manifest = await sessionMoveManifest(source, sourcePath, sessionId);
		const arrived: SessionMoveResume = { sessionId, lane: targetLane, model, continueWork: entry.continueWork };
		const arrivalKey = arrivalLaneKey(to, targetLane);
		// «Riportala qui»: la chat arrivata e mai riaperta fa il viaggio inverso.
		const back = async (): Promise<void> => {
			try {
				const returned = await invoke<string>('session_move_export', {
					projectPath: targetPath, session: sessionId, rpcId: null,
					target: {
						machine: machineTrueId(source), projectPath: from.canonicalProjectPath ?? '',
						sourcePath: targetPath, targetPath: sourcePath, model: null
					}
				}, { machine: destination });
				await importTranscript(source, sourcePath, targetPath, sessionId, returned, '', '');
			} catch (error) {
				noteMoveOutcome(arrivalKey, {
					...moveOutcomesFor(arrivalKey).find((row) => row.key === 'move-resume-failed')!,
					detail: moveErrorText(error)
				});
				return;
			}
			arrivedMoves.delete(sessionId);
			clearMoveOutcome(arrivalKey, 'move-resume-failed');
			if (carried > 0) {
				await bringChangesBack(originKey, ++noticeSeq, {
					fromMachine: from.machineId, fromPath: sourcePath, toMachine: to.machineId, toPath: targetPath
				});
			}
			if (projectStore.activeId === to.id) projectStore.setActive(from.id);
			await session.reopen(sessionId);
		};
		const complete = async (): Promise<SwitchResult> => {
			arrivedMoves.set(sessionId, { to: to.id, result: arrived });
			if (!await openArrived(pair, arrived, resume, back)) return 'blocked';
			// L'avviso si aggancia alla corsia che la copia di arrivo mostra davvero:
			// con una corsia diversa da quella di partenza la chiave di `to.lane`
			// non e' montata e l'avviso non si vedeva (S3-19).
			notifyMoved(arrivalKey, carried, {
				fromMachine: from.machineId, fromPath: sourcePath,
				toMachine: to.machineId, toPath: targetPath
			});
			noteArrival(arrivalKey, pair, carried);
			// Lo spostamento e' riuscito: le righe dei tentativi falliti precedenti
			// non sono piu' un problema da sistemare.
			clearMoveOutcome(originKey, 'move-failed', 'move-rolled-back', 'move-stranded', 'move-readonly');
			return 'moved';
		};
		// L'import si ripete con lo *stesso* transcript: un nuovo tentativo non
		// cambia versione, e il backend lo riusa solo se coincide (S11-S2).
		try {
			await importTranscript(
				destination, targetPath, sourcePath, sessionId,
				transcript, manifest.originPath, manifest.transferId
			);
		} catch (error) {
			if (!(error instanceof RefusedTransfer)) {
				// Esito incerto: non si sa se la destinazione ha scritto. La
				// partenza resta protetta e le modifiche restano dove sono; si
				// riprende dallo stesso trasferimento, senza aprire due
				// scrittori (S11-S2).
				let settling = false;
				const settle = async (): Promise<void> => {
					if (settling) return;
					settling = true;
					try {
						await importTranscript(
							destination, targetPath, sourcePath, sessionId,
							transcript, manifest.originPath, manifest.transferId
						);
					} catch (failure) {
						settling = false;
						if (!(failure instanceof RefusedTransfer)) return;
						clearMoveOutcome(originKey, 'move-readonly');
						await unwind(failure);
						return;
					}
					clearMoveOutcome(originKey, 'move-readonly');
					await complete();
				};
				noteMoveOutcome(originKey, {
					key: 'move-readonly',
					tone: 'warn',
					pair,
					fromOnly: true,
					locks: true,
					title: m.move_outcome_readonly_title(),
					body: m.move_outcome_readonly_body({ machine: machineName(destination) }),
					detail: moveErrorText(error),
					waiting: to.machineId ? m.move_outcome_readonly_wait() : undefined,
					actions: [{ label: m.move_outcome_check(), run: settle, primary: true }]
				});
				// Torna in linea: si riprova senza aspettare un clic.
				if (to.machineId) {
					void (async () => {
						while (moveOutcomesFor(originKey).some((row) => row.key === 'move-readonly')) {
							await sleep(5_000);
							if (linkStore.machineFor(to.machineId)?.online) await settle();
						}
					})();
				}
				return 'blocked';
			}
			// Rifiuto certo: la destinazione non ha ricevuto nulla.
			await unwind(error);
			return 'blocked';
		}
		setMoveStep(entry, 'resume', 'active');
		return await complete();
	} catch (error) {
		noteFailed(error);
		return 'blocked';
	} finally {
		closeDecision(entry);
		running.delete(laneKey);
		if (transit) endTransit(transit);
	}
}

/** «Riprova» di una riga d'esito: la scheda riapre con la stessa richiesta. */
function retryMoveAction(
	from: Project,
	to: Project,
	session: AgentSession,
	resume: (result: SessionMoveResume) => Promise<void>,
	continueWork: boolean
): MoveOutcomeAction {
	return { label: m.move_outcome_retry(), run: () => continueSessionOn(from, to, session, resume, continueWork), primary: true };
}

/** Lo spostamento si prenota e parte da solo a turno finito (R-MI-62). */
function deferSwitch(
	from: Project,
	to: Project,
	session: AgentSession,
	sessionKey: string,
	resume: (result: SessionMoveResume) => Promise<void>,
	continueWork: boolean
): void {
	// La scheda prende il posto del composer con l'attesa gia' in corso: il
	// timer si vede e «Annulla attesa» ferma la prenotazione (COM-007).
	const entry = openDecision({
		id: ++decisionSeq,
		sessionKey,
		fromMachine: machineName(from.machineId),
		toMachine: machineName(to.machineId),
		fromProjectId: from.id,
		toProjectId: to.id,
		files: 0,
		model: null,
		block: ownBlock(from, session),
		waitingSince: Date.now(),
		interrupt: 'available',
		interruptBlock: null,
		steps: [],
		phase: 'ask'
	}, from, to, session, continueWork);
	const deferred: DeferredSwitch = { cancelled: false, sessionId: session.sessionId ?? '' };
	const noticeId = ++noticeSeq;
	pendingSwitches.set(sessionKey, deferred);
	setNotice(sessionKey, { id: noticeId, kind: 'deferred', machine: machineName(to.machineId), count: 0 });
	// Il conteggio dei file arriva appena il preventivo risponde: la scheda
	// intanto mostra gia' che l'attesa e' in corso.
	void filesInFlight(from, session).then((files) => updateDecision(entry, { files }));
	void (async () => {
		if (!await waitForTurnEnd(session, entry, () => deferred.cancelled || entry.cancelled)) {
			closeDecision(entry);
			return;
		}
		pendingSwitches.delete(sessionKey);
		clearNotice(sessionKey, noticeId);
		// La corsia puo' aver ripreso un'altra chat nel frattempo: spostare
		// quella nuova significherebbe portare via un lavoro che l'utente non
		// ha prenotato (S4-14).
		if (deferred.sessionId && session.sessionId !== deferred.sessionId) {
			studioLog.info('session', `spostamento prenotato annullato: la corsia ha ripreso ${session.sessionId ?? 'nessuna chat'}`);
			closeDecision(entry);
			return;
		}
		updateDecision(entry, { block: null, waitingSince: null, interrupt: null });
		await planAndRun(from, to, session, sessionKey, resume, continueWork, entry, true);
	})();
}

/**
 * Il blocco che la scheda mostra prima ancora di partire: file non salvati e
 * conflitto chiedono una decisione o un'azione, quindi si vedono subito. Un
 * agente al lavoro o una domanda in attesa li aspetta il flusso, col timer
 * nella scheda («Annulla attesa»), appena si preme «Continua».
 */
function blockingPlan(from: Project, to: Project, session: AgentSession): MoveBlock | null {
	const state = decision(from, to, session);
	if (!isBlocked(state)) return null;
	if (state.blocked === 'agent' || state.blocked === 'question') return null;
	return blockedCard(state, from, to, session);
}

/**
 * Preflight e decisione (COM-005, COM-007): la scheda mostra cosa viaggia, il
 * modello sostitutivo e il blocco eventuale; «Continua» fa partire i passi.
 * `existing` e' la scheda gia' aperta per un'attesa prenotata; `autoStart` fa
 * partire senza una seconda conferma appena la prenotazione e' matura.
 */
async function planAndRun(
	from: Project,
	to: Project,
	session: AgentSession,
	sessionKey: string,
	resume: (result: SessionMoveResume) => Promise<void>,
	continueWork: boolean,
	existing?: MoveDecisionEntry,
	autoStart = false
): Promise<SwitchResult> {
	const toMachine = machineName(to.machineId);
	// Il piano si legge prima di aprire la scheda: la prima cosa che l'utente
	// vede dice gia' quanti file viaggiano e se il modello manca.
	const plan = await readMovePlan(from, to, session);
	const initialBlock = plan.block ?? blockingPlan(from, to, session);
	const entry = existing ?? openDecision({
		id: ++decisionSeq,
		sessionKey,
		fromMachine: machineName(from.machineId),
		toMachine,
		fromProjectId: from.id,
		toProjectId: to.id,
		files: plan.files,
		model: plan.model,
		block: initialBlock,
		waitingSince: null,
		interrupt: null,
		interruptBlock: null,
		steps: [],
		phase: 'ask'
	}, from, to, session, continueWork);
	if (existing) {
		updateDecision(entry, { files: plan.files, model: plan.model, block: initialBlock, waitingSince: null });
		if (entry.cancelled) return cancelledMove(entry);
	}
	// Prenotato a fine turno: se la strada e' libera si parte. Altrimenti si
	// aspetta la scheda, come per una richiesta esplicita. Con un modello
	// assente sulla destinazione non si parte mai da soli: il sostituto e'
	// una scelta e la scheda mostra il selettore (F11-S1).
	// Il selettore del modello si vede solo nella vista dei fatti: se la
	// scheda parte da un blocco, non e' ancora stato mostrato.
	let selectorShown = !initialBlock && Boolean(plan.model);
	let answer: MoveAnswer | null = autoStart && !initialBlock && !plan.model
		? { kind: 'continue', model: null }
		: null;
	for (;;) {
		if (!answer) answer = await waitForMoveAnswer(entry);
		if (answer.kind === 'cancel') return cancelledMove(entry);
		// Ogni risposta rilegge macchina e modelli: un collegamento tornato in
		// linea o un modello impostato nel frattempo sbloccano la scheda.
		const next = await readMovePlan(from, to, session);
		const block = next.block ?? blockingPlan(from, to, session);
		updateDecision(entry, { files: next.files, model: next.model, block });
		if (block) {
			answer = null;
			continue;
		}
		// Sciolto un blocco con un modello da scegliere, si torna ai fatti col
		// selettore invece di ripartire col predefinito: la scelta non e' mai
		// stata mostrata (F11-S1).
		if (next.model && !selectorShown) {
			selectorShown = true;
			answer = null;
			continue;
		}
		return runMove({
			entry,
			from,
			to,
			session,
			resume,
			model: answer.model ?? next.model?.fallback ?? null
		});
	}
}

/**
 * Chat vuota: si passa alla copia gemella senza dialoghi. Le modifiche non
 * committate seguono lo stesso (R-MI-63), ma un loro intoppo non deve
 * ricreare l'attesa che R-MI-62 toglie: si avvisa e si passa lo stesso.
 * L'avviso va sulla corsia di arrivo, che è quella che l'utente vedrà.
 */
async function instantSwitch(from: Project, to: Project, session: AgentSession | undefined): Promise<SwitchResult> {
	const originKey = session?.sessionKey ?? laneSessionKey(from.id, from.lane.laneId);
	// La copia di questa finestra risponde sempre; una gemella spenta no.
	if (to.machineId && to.machineId !== LOCAL_MACHINE && !linkStore.machineFor(to.machineId)?.online) {
		noteMoveOutcome(originKey, {
			key: 'instant-offline',
			tone: 'warn',
			title: m.lane_machine_unavailable({ machine: machineName(to.machineId) })
		});
		return 'blocked';
	}
	const source = from.machineId ?? LOCAL_MACHINE;
	const sourcePath = session?.cwd ?? from.canonicalProjectPath ?? '';
	const targetPath = to.canonicalProjectPath ?? '';
	// La copia di arrivo si attiva subito: gli avvisi vanno nella sua chat.
	const arrivalKey = laneSessionKey(to.id, to.lane.laneId);
	if (!isLaneMove(from) && sourcePath && targetPath) {
		try {
			const commit = await headOf(sourcePath, source);
			const pending = commit
				? (await invoke<{ files: number }>('copy_wip_estimate', { projectPath: sourcePath }, { machine: source })).files
				: 0;
			// R-MI-63 eredita da R-MI-28 il vincolo sul lavoro in corso: un altro
			// agente, una domanda o file non salvati in una delle due cartelle
			// non si toccano. La chat vuota passa lo stesso, le modifiche no.
			const occupied = pending > 0 && [folderState(from, sourcePath), folderState(to, targetPath)]
				.some((state) => state.working || state.question || state.unsaved.length > 0);
			if (occupied) {
				noteMoveOutcome(arrivalKey, {
					key: 'instant-busy',
					tone: 'info',
					title: m.move_outcome_busy_title({ machine: machineName(from.machineId) }),
					body: m.copies_move_busy({ from: machineName(from.machineId) })
				});
			} else if (commit && pending > 0) {
				updateTransit(originKey, { phase: 'carry', files: pending });
				const carried = await carryChanges(from, to, sourcePath, targetPath, commit);
				clearMoveOutcome(arrivalKey, 'instant-busy', 'instant-failed');
				// L'avviso si aggancia alla corsia che la copia di arrivo
				// attiverà: è lì che l'utente si troverà dopo il cambio.
				notifyMoved(arrivalKey, carried, {
					fromMachine: from.machineId, fromPath: sourcePath,
					toMachine: to.machineId, toPath: targetPath
				});
			}
		} catch (error) {
			noteMoveOutcome(arrivalKey, {
				key: 'instant-failed',
				tone: 'error',
				title: m.copies_move_failed({ from: machineName(source), error: moveErrorText(error) })
			});
		}
	}
	return 'instant';
}

/**
 * Porta questa chat sulla copia `to` del progetto. Il risultato dice al
 * chiamante se attivare subito la copia (`instant`), se lo spostamento e'
 * gia' avvenuto (`moved`) o se non deve toccare nulla (`deferred`, `pending`,
 * `blocked`, `cancelled`).
 */
export async function continueSessionOn(
	from: Project,
	to: Project,
	session: AgentSession | undefined,
	resume: (result: SessionMoveResume) => Promise<void>,
	/** Un tentativo precedente ha gia' interrotto il lavoro: all'arrivo riparte. */
	continueWork = false
): Promise<SwitchResult> {
	if (!from.canonicalProjectPath || !to.canonicalProjectPath || from.lane.kind === 'lab') return 'blocked';
	const sessionKey = session?.sessionKey ?? laneSessionKey(from.id, from.lane.laneId);
	// Uno spostamento gia' in corso su questa corsia non si annulla con un
	// secondo comando: la scheda dei passi resta e non parte un secondo
	// trasferimento (F11-S2).
	if (running.has(laneSessionKey(from.id, from.lane.laneId))) return 'pending';
	// Una richiesta esplicita prende il posto di quella prenotata: l'utente ha
	// scelto di nuovo, magari per un'altra macchina.
	cancelMachineSwitch(sessionKey);
	if (isEmptyChat(session)) return instantSwitch(from, to, session);
	// Da qui in poi la sessione c'e' e ha una conversazione: la scheda e il
	// flusso la ricevono sempre come parametro.
	const active = session!;
	clearMoveOutcome(sessionKey, 'move-failed', 'move-rolled-back');
	// Senza processo non c'e' nulla da esportare: o la chat e' gia' arrivata e
	// va solo riaperta, o qui non e' aperta.
	if (active.client.id === null) {
		const arrived = arrivedMoves.get(active.sessionId ?? '');
		if (arrived?.to !== to.id) {
			noteMoveOutcome(sessionKey, {
				key: 'move-failed',
				tone: 'error',
				surface: 'stage',
				title: m.move_outcome_failed_title({ machine: machineName(from.machineId) }),
				body: m.session_move_not_open(),
				dismiss: m.move_outcome_stay()
			});
			return 'blocked';
		}
		const laneKey = laneSessionKey(from.id, from.lane.laneId);
		running.add(laneKey);
		const transit = beginTransit(sessionKey, machineName(from.machineId), machineName(to.machineId));
		updateTransit(sessionKey, { phase: 'resume' });
		try {
			const pair: MovePair = { from, to, toLane: arrived.result.lane, sessionId: arrived.result.sessionId };
			if (!await openArrived(pair, arrived.result, resume)) return 'blocked';
			noteArrival(arrivalLaneKey(to, arrived.result.lane), pair, 0);
			clearMoveOutcome(sessionKey, 'move-failed');
			return 'moved';
		} finally {
			running.delete(laneKey);
			endTransit(transit);
		}
	}
	const result = decision(from, to, active);
	if (result === 'defer') {
		deferSwitch(from, to, active, sessionKey, resume, continueWork);
		return 'deferred';
	}
	// Blocchi e rifiuti non aprono finestre: sono stati della scheda (COM-007).
	return planAndRun(from, to, active, sessionKey, resume, continueWork);
}
