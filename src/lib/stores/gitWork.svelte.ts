import type { UiError } from '#lib/components/git/errorText.ts';

export type GitWorkKey =
	| 'commit' | 'commit_push' | 'publish' | 'push' | 'pull' | 'fetch' | 'merge'
	| 'delete' | 'base' | 'pr_create' | 'pr_merge' | 'operation';

/**
 * Comando lanciato a mano dalla colonna Git, il suo esito e la bozza del
 * commit (RAM-028). La colonna si smonta a ogni cambio di progetto mentre git
 * continua a lavorare: tenendo qui lo stato, tornando si ritrova il comando in
 * corso e non un pulsante pronto a rilanciarlo.
 */
class GitWork {
	running = $state<GitWorkKey | null>(null);
	startedAt = $state(0);
	/** Ultimo comando riuscito, finche' il suo esito resta a vista. */
	done = $state<GitWorkKey | null>(null);
	notice = $state<string | null>(null);
	error = $state<UiError | null>(null);
	/** Dettaglio della pull (per esempio lo stash autostash non riapplicato). */
	bannerDetail = $state<string | null>(null);
	/** La pull ha trovato rami divergenti e aspetta una scelta. */
	pullChoiceOpen = $state(false);
	hookError = $state<{ message: string; detail: string | null } | null>(null);
	message = $state('');
	messageTouched = $state(false);
	excluded = $state<string[]>([]);

	/** Ramo su cui e' partito l'ultimo comando. */
	#branch = '';

	begin(key: GitWorkKey, branch: string): void {
		this.running = key;
		this.#branch = branch;
		this.startedAt = Date.now();
		this.done = null;
		this.notice = null;
		this.error = null;
		this.bannerDetail = null;
	}

	/** Passo successivo dello stesso comando («Commit e push»). */
	step(key: GitWorkKey): void {
		this.running = key;
	}

	finish(): void {
		this.done = this.notice && !this.error ? this.running : null;
		this.running = null;
	}

	forgetOtherBranch(branch: string): void {
		if (this.running || this.#branch === branch) return;
		this.clearNotice();
		this.error = null;
		this.hookError = null;
	}

	clearNotice(): void {
		this.notice = null;
		this.done = null;
	}
}

export type { GitWork };

const works = new Map<string, GitWork>();

/** Stato della cartella `key` (macchina e percorso), lo stesso a ogni apertura della colonna. */
export function gitWorkFor(key: string): GitWork {
	let work = works.get(key);
	if (!work) {
		work = new GitWork();
		works.set(key, work);
	}
	return work;
}
