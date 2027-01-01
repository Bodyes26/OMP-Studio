import { SvelteMap } from 'svelte/reactivity';
import type { AgentSession } from '#lib/agent/session.svelte.ts';
import { browserCellPath, browserTurnPath, type BrowserStep } from '#lib/agent/tools/browserPath.ts';

// La chat e la lavagna sono sorelle. Le azioni restano legate al composer
// della sessione che ha prodotto il percorso, anche cambiando corsia.
export const browserWorkspaces = new SvelteMap<AgentSession, BrowserWorkspace>();

export class BrowserWorkspace {
	mode = $state<'board' | 'browser' | 'both'>('board');
	pinned = $state<string | null>(null);
	stepId = $state<string | undefined>();
	readonly latest = $derived.by(() => {
		const entry = this.session.entries.findLast((e) =>
			e.kind === 'tool' && e.toolName === 'eval' && browserCellPath(e.result)?.steps.length
		);
		return entry?.kind === 'tool' ? entry.toolCallId : null;
	});
	readonly path = $derived.by(() => {
		const id = this.pinned ?? this.latest;
		return id ? browserTurnPath(this.session.entries, id) : null;
	});

	constructor(
		private session: AgentSession,
		readonly report: (steps: readonly BrowserStep[], index: number) => void,
		readonly repeat: (steps: readonly BrowserStep[]) => void
	) {}

	open(toolCallId: string) {
		this.pinned = toolCallId === this.latest ? null : toolCallId;
		this.stepId = undefined;
		this.mode = 'browser';
	}
}
