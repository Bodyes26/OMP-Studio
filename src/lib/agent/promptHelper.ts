// Chiamata effimera al classificatore/riscrittore facoltativo del composer.
//
// Il backend Rust esegue `omp -p` in isolamento (senza sessione, senza tool,
// nella propria cartella temporanea) e applica il ripiego compatibile. Qui si
// gestiscono solo annullamento della richiesta, cancellazione del processo sul
// backend e registrazione dell'utilizzo reale nelle statistiche dell'assistente.
// L'organizzazione di debounce, riuso e scarto delle analisi superate resta al
// chiamante, che annulla il proprio AbortController.

import { randomUUID } from '../utils/randomId.ts';
import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { assistantSettings } from '#lib/stores/composerAssistant.svelte.ts';
import { localIntelligence } from '#lib/stores/localIntelligence.svelte.ts';

export type PromptHelperKind = 'classify' | 'rewrite' | 'prepare';
export type PromptHelperLevel = 'A' | 'B' | 'C';

export interface PromptHelperArgs {
	kind: PromptHelperKind;
	text: string;
	model: string;
	fallback: string;
	level: PromptHelperLevel;
	signal: AbortSignal;
	machineId: string;
}

interface PromptHelperUsage {
	input: number;
	output: number;
}

interface PromptHelperResponse {
	output: string;
	model: string;
	usage?: PromptHelperUsage | null;
}

let jobCounter = 0;

function abortError(): DOMException {
	return new DOMException('Prompt helper aborted', 'AbortError');
}

function newJobId(): string {
	jobCounter += 1;
	const random = randomUUID() ?? Math.random().toString(36).slice(2);
	return `prompt-helper-${Date.now().toString(36)}-${jobCounter}-${random}`;
}

/**
 * Esegue l'assistente effimero con il modello indicato, ripiegando su `fallback`
 * se il primario fallisce o produce un risultato non valido. Restituisce il solo testo prodotto;
 * lancia `AbortError` se `signal` viene annullato.
 */
export async function runPromptHelper(args: PromptHelperArgs): Promise<string> {
	const text = args.text.trim();
	if (!text) return '';
	if (args.signal.aborted) throw abortError();

	const model = args.model.trim();
	const fallback = args.fallback.trim();
	const machine = (args.machineId || LOCAL_MACHINE) as MachineId;
	const jobId = newJobId();
	let activeMachine = LOCAL_MACHINE;

	async function generate(): Promise<PromptHelperResponse> {
		if (args.kind !== 'prepare' && localIntelligence.mode !== 'omp') {
			const output = await localIntelligence.generate({
				kind: args.kind, prompt: text, level: args.level, jobId
			});
			if (args.signal.aborted) throw abortError();
			if (output === null) throw new Error('prompt-helper: local generation unavailable');
			if (output !== undefined) return { output, model: 'Apple Intelligence' };
		}
		if (!model && !fallback) throw new Error('prompt-helper: no model configured');
		activeMachine = machine;
		return invoke<PromptHelperResponse>('run_prompt_helper', {
			kind: args.kind, text, model, fallback, level: args.level, jobId
		}, { machine });
	}
	const request = generate();

	const { promise: aborted, reject: rejectAborted } = Promise.withResolvers<never>();
	const onAbort = () => {
		void invoke<boolean>('cancel_prompt_helper', { jobId }, { machine: activeMachine }).catch(() => {});
		rejectAborted(abortError());
	};
	if (args.signal.aborted) {
		onAbort();
	} else {
		args.signal.addEventListener('abort', onAbort, { once: true });
	}

	try {
		const result = await Promise.race([request, aborted]);
		if (args.signal.aborted) throw abortError();
		const output = typeof result?.output === 'string' ? result.output.trim() : '';
		if (!output) throw new Error('prompt-helper: empty output');
		const usedModel =
			typeof result.model === 'string' && result.model.trim() ? result.model.trim() : model || fallback;
		const usage = result.usage ?? (usedModel === 'Apple Intelligence' ? { input: 0, output: 0 } : null);
		if (
			usage &&
			Number.isFinite(usage.input) &&
			Number.isFinite(usage.output)
		) {
			try {
				assistantSettings.record(
					args.kind === 'classify' ? 'classify' : 'rewrite',
					usedModel,
					Math.max(0, Math.trunc(usage.input)),
					Math.max(0, Math.trunc(usage.output))
				);
			} catch {
				// Un errore delle statistiche non deve far perdere il testo prodotto.
			}
		}
		return output;
	} catch (error) {
		if (args.signal.aborted) {
			// onAbort ha gia' annullato il job sulla macchina che lo stava eseguendo.
			throw abortError();
		}
		throw error;
	} finally {
		args.signal.removeEventListener('abort', onAbort);
	}
}
