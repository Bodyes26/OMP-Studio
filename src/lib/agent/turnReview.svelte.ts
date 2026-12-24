/**
 * Esiti di «Controlla» per turno (CRI-001). In memoria: un controllo si rifa'
 * con un clic e i riferimenti valgono finche' la chat e' quella.
 */
import { invoke } from '#lib/backend/ipc.ts';
import { settingsStore } from '#lib/stores/settings.svelte.ts';
import { findUsages } from '#lib/editor/symbolUsages.svelte.ts';
import type { AgentSession } from './session.svelte';
import { buildReviewMaterial, resolveReview, type RawReviewPoint, type ReviewPoint } from './turnReview';
import { nameFindings, namesToSearch, turnNames, type NameFindings } from './turnNames';

/** Esito del confronto dei nomi (EDC-005); `error` = la ricerca non e' completa. */
export type NameCheck = NameFindings | 'error' | null;

export type TurnReviewState =
	| { status: 'running' }
	| { status: 'error'; message: string; names: NameCheck }
	| { status: 'done'; points: ReviewPoint[]; truncated: boolean; names: NameCheck };

async function checkNames(session: AgentSession, turn: TurnRef): Promise<NameCheck> {
	const names = turnNames(session.entries, turn.userEntryId);
	const wanted = namesToSearch(names);
	if (wanted.length === 0) return null;
	try {
		return nameFindings(names, await findUsages(session.cwd, wanted, session.machineId));
	} catch {
		return 'error';
	}
}

/** Turno: messaggio che lo apre e istante dell'ultima risposta. */
export interface TurnRef {
	userEntryId: number;
	assistantTs: number | null;
}

class TurnReviewStore {
	#states = $state<Record<string, TurnReviewState>>({});

	#key(session: AgentSession, turn: TurnRef): string {
		return `${session.sessionId}|${turn.assistantTs ?? `#${turn.userEntryId}`}`;
	}

	get(session: AgentSession, turn: TurnRef): TurnReviewState | null {
		return this.#states[this.#key(session, turn)] ?? null;
	}

	dismiss(session: AgentSession, turn: TurnRef): void {
		delete this.#states[this.#key(session, turn)];
	}

	async run(session: AgentSession, turn: TurnRef): Promise<void> {
		const key = this.#key(session, turn);
		if (this.#states[key]?.status === 'running') return;
		const material = buildReviewMaterial(session.entries, turn.userEntryId);
		this.#states[key] = { status: 'running' };
		const checking = checkNames(session, turn);
		if (!material) {
			this.#states[key] = { status: 'done', points: [], truncated: false, names: await checking };
			return;
		}
		try {
			const raw = await invoke<RawReviewPoint[]>('review_turn', {
				material: material.text,
				modelSelector: settingsStore.suggestions.modelSelector.trim() || null,
				projectPath: session.cwd || null
			});
			this.#states[key] = { status: 'done', points: resolveReview(material, raw), truncated: material.truncated, names: await checking };
		} catch (error) {
			this.#states[key] = { status: 'error', message: error instanceof Error ? error.message : String(error), names: await checking };
		}
	}
}

export const turnReviews = new TurnReviewStore();
