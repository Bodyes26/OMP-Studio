<script lang="ts">
	/**
	 * Commit semplice (RAM-010).
	 *
	 * Tutti i file sono inclusi per default; la spunta li esclude. Il messaggio
	 * e' proposto dall'AI una volta e non sovrascrive mai quello scritto
	 * dall'utente. Hook e firma restano quelli configurati: il loro errore si
	 * mostra con il dettaglio espandibile.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronDown, IconSparkles } from '#lib/icons.ts';
	import GitStatusMark from '#lib/ui/GitStatusMark.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import type { CommitFileRow } from './types.ts';
	import { chatReveal } from '#lib/agent/motion.ts';

	let {
		files,
		excluded,
		message,
		suggesting,
		suggestDisabledReason,
		committing,
		commitBlockReason,
		pushBlockReason,
		selectedCount,
		hookError,
		onToggleFile,
		onMessage,
		onSuggest,
		onCommit,
		onCommitAndPush,
		onOpenDiff
	}: {
		files: CommitFileRow[];
		excluded: string[];
		message: string;
		suggesting: boolean;
		suggestDisabledReason: string | null;
		committing: boolean;
		commitBlockReason: string | null;
		/** Motivo per cui «Commit e push» non e' disponibile (remote mancante o ambiguo). */
		pushBlockReason: string | null;
		selectedCount: number;
		hookError: { message: string; detail: string | null } | null;
		onToggleFile: (path: string) => void;
		onMessage: (text: string) => void;
		onSuggest: () => void;
		onCommit: () => void;
		onCommitAndPush: () => void;
		onOpenDiff: (path: string) => void;
	} = $props();

	let hookOpen = $state(false);
	/** Oltre questa quantita' le righe cambiano senza animazione: ogni ingresso misura il layout. */
	const ANIMATED_ROWS = 40;
	const rowMotion = $derived({ blur: 2, duration: files.length > ANIMATED_ROWS ? 0 : undefined });

	function baseName(path: string): string {
		return path.split('/').pop() || path;
	}

	function dirName(path: string): string {
		const idx = path.lastIndexOf('/');
		return idx === -1 ? '' : path.slice(0, idx + 1);
	}
</script>

<div class="commit-box">
	<div class="section-label">
		{m.git_uncommitted()}
		{#if files.length > 0}<span class="count">{files.length}</span>{/if}
		{#if committing}<StatusMark status="running" />{/if}
	</div>

	{#if files.length === 0}
		<div class="clean">{m.git_clean_tree()}</div>
	{:else}
		<div class="exclude-hint">{m.gitcol_commit_exclude_hint()}</div>
		<div class="file-list">
			{#each files as file (file.path)}
				<div class="file-row" class:excluded={excluded.includes(file.path)} transition:chatReveal={rowMotion}>
					<label class="file-check" title={m.gitcol_commit_exclude({ path: file.path })}>
						<input
							type="checkbox"
							checked={!excluded.includes(file.path)}
							onchange={() => onToggleFile(file.path)}
						/>
					</label>
					<span class="file-status"><GitStatusMark status={file.status} /></span>
					<button
						type="button"
						class="file-open"
						title={m.l10n_cmp_git_file_diff_head_title({ path: file.path })}
						onclick={() => onOpenDiff(file.path)}
					>
						<span class="file-name">{baseName(file.path)}</span>
						{#if dirName(file.path)}<span class="file-dir">{dirName(file.path)}</span>{/if}
					</button>
					{#if file.insertions !== null || file.deletions !== null}
						<span class="nums">
							{#if file.insertions}<span class="ins">+{file.insertions}</span>{/if}
							{#if file.deletions}<span class="del">−{file.deletions}</span>{/if}
						</span>
					{/if}
				</div>
			{/each}
		</div>

		<div class="message-block">
			<div class="message-head">
				<label class="message-label" for="git-col-commit-message">{m.gitcol_commit_message()}</label>
				<button
					type="button"
					class="suggest-btn"
					disabled={suggesting || committing || Boolean(suggestDisabledReason)}
					title={suggestDisabledReason ?? m.gitcol_commit_suggest()}
					aria-label={m.gitcol_commit_suggest()}
					onclick={onSuggest}
				>
					{#if suggesting}<StatusMark status="running" />{:else}<IconSparkles />{/if}
				</button>
			</div>
			<textarea
				id="git-col-commit-message"
				class="ui-input commit-message"
				rows="3"
				placeholder={m.gitcol_commit_placeholder()}
				value={message}
				disabled={committing}
				oninput={(e) => onMessage(e.currentTarget.value)}
			></textarea>
			{#if commitBlockReason}
				<div class="blocked" role="status">{commitBlockReason}</div>
			{/if}
			<div class="commit-actions">
				<button
					type="button"
					class="ui-button ui-button-primary commit-btn"
					disabled={committing || Boolean(commitBlockReason)}
					title={commitBlockReason ?? m.gitcol_commit_btn()}
					onclick={onCommit}
				>
					{#if committing}<StatusMark status="running" />{:else}{m.gitcol_commit_btn()}{/if}
				</button>
				<button
					type="button"
					class="ui-button ui-button-secondary commit-btn"
					disabled={committing || Boolean(commitBlockReason) || Boolean(pushBlockReason)}
					title={commitBlockReason ?? pushBlockReason ?? m.gitcol_commit_push()}
					onclick={onCommitAndPush}
				>
					{m.gitcol_commit_push()}
				</button>
			</div>
			<div class="commit-note">
				{m.gitcol_commit_selected({ count: selectedCount })} · {m.gitcol_commit_hooks_note()}
			</div>
		</div>
	{/if}

	{#if hookError}
		<div class="hook-error" role="alert">
			<button type="button" class="hook-head" aria-expanded={hookOpen} onclick={() => (hookOpen = !hookOpen)}>
				<span class="hook-chevron" class:open={hookOpen} aria-hidden="true"><IconChevronDown /></span>
				<span>{hookError.message}</span>
			</button>
			{#if hookOpen && hookError.detail}
				<pre class="hook-detail">{hookError.detail}</pre>
			{/if}
		</div>
	{/if}
</div>

<style>
	.commit-box {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--line);
	}

	.section-label {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: var(--space-2) var(--space-2) var(--space-1);
		color: var(--ink-muted);
		font-size: var(--text-label);
		font-weight: 500;
	}

	.count {
		background: var(--bg-active);
		color: var(--ink-muted);
		border-radius: var(--radius-full);
		padding: 0 6px;
		line-height: 16px;
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
	}

	.clean {
		padding: 0 var(--space-2);
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	.exclude-hint {
		padding: 0 var(--space-2);
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.file-list {
		display: flex;
		flex-direction: column;
	}

	.file-row {
		display: flex;
		align-items: center;
		gap: 4px;
		margin: 1px var(--space-2);
		padding: 2px var(--space-1);
		min-height: 26px;
		border-radius: var(--radius-sm);
	}

	.file-row:hover {
		background: var(--bg-hover);
	}

	.file-row.excluded .file-open,
	.file-row.excluded .file-status,
	.file-row.excluded .nums {
		opacity: 0.45;
	}

	.file-open,
	.file-status,
	.nums {
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.file-check {
		display: inline-flex;
		align-items: center;
		padding: 0 1px;
		cursor: pointer;
	}

	.file-check input {
		width: 12px;
		height: 12px;
		accent-color: var(--brand-ink);
		cursor: pointer;
	}

	.file-status {
		display: inline-flex;
		flex-shrink: 0;
	}

	.file-open {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: 1;
		min-width: 0;
		padding: 2px 0;
		background: none;
		border: none;
		color: var(--ink);
		cursor: pointer;
		text-align: left;
		font-family: var(--font-ui);
		font-size: var(--text-body);
	}

	.file-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.file-dir {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	.nums {
		display: inline-flex;
		gap: 4px;
		flex-shrink: 0;
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
	}

	.ins { color: var(--success); }
	.del { color: var(--danger); }

	.message-block {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-2) 0;
	}

	.message-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.message-label {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.suggest-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 22px;
		background: none;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink-faint);
		cursor: pointer;
		--icon-size: 14px;
	}

	.suggest-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.suggest-btn:disabled {
		cursor: default;
		opacity: 0.6;
	}

	.commit-message {
		width: 100%;
		min-height: 52px;
		padding: var(--space-1) 6px;
		font-family: var(--font-ui);
		font-size: var(--text-body);
		line-height: 1.35;
		resize: vertical;
	}

	.blocked {
		font-size: var(--text-meta);
		color: var(--warn);
		line-height: 1.3;
	}

	.commit-actions {
		display: flex;
		gap: var(--space-1);
	}

	.commit-btn {
		flex: 1;
		height: 26px;
		padding: 0 var(--space-2);
		font-size: var(--text-caption);
	}

	.commit-note {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.hook-error {
		margin: var(--space-1) var(--space-2) 0;
		padding: var(--space-1) var(--space-2);
		background: color-mix(in oklab, var(--danger) 8%, transparent);
		border: 1px solid color-mix(in oklab, var(--danger) 30%, var(--line));
		border-radius: var(--radius-md);
	}

	.hook-head {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		padding: 0;
		background: none;
		border: none;
		color: var(--danger);
		font-size: var(--text-meta);
		cursor: pointer;
		text-align: left;
	}

	.hook-chevron {
		display: inline-flex;
		color: var(--danger);
		transition: transform var(--dur-fast) var(--ease-out);
		--icon-size: 12px;
	}

	.hook-chevron.open {
		transform: rotate(180deg);
	}

	.hook-detail {
		margin: var(--space-1) 0 0;
		padding: var(--space-1);
		background: var(--bg-sunken);
		border-radius: var(--radius-sm);
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		line-height: 1.4;
		white-space: pre-wrap;
		word-break: break-word;
		max-height: 180px;
		overflow: auto;
	}
</style>
