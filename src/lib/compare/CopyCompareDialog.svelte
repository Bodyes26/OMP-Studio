<script lang="ts">
	import Dialog from '#lib/ui/Dialog.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { copyCompare } from './copyCompare.svelte.ts';
	import { variantChoices, type CompareSide } from './copyCompare.ts';

	let diffHost = $state<HTMLDivElement | null>(null);
	let diffLoading = $state(false);
	let diffError = $state<string | null>(null);
	let diffEditor: any = null;
	let mountToken = 0;

	const left = $derived(copyCompare.left);
	const right = $derived(copyCompare.right);
	const plan = $derived(copyCompare.plan);
	const result = $derived(copyCompare.result);
	const loading = $derived(copyCompare.loading || copyCompare.comparing);

	function formatSize(bytes: number | null): string {
		if (bytes === null) return '';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	function statusText(side: CompareSide): string {
		const machine = side.copy.name;
		switch (side.state) {
			case 'missing': return m.compare_status_missing({ machine });
			case 'denied': return m.compare_status_denied({ machine });
			case 'binary': return m.compare_status_binary({ machine });
			case 'too_large': return m.compare_status_too_large({ machine });
			case 'case':
			case 'ambiguous': return m.compare_status_ambiguous({ machine });
			case 'invalid': return m.compare_status_error({ machine });
			default:
				return side.copy.local || side.copy.online
					? m.compare_status_error({ machine })
					: m.compare_status_offline({ machine });
		}
	}

	function disposeDiff(): void {
		if (!diffEditor) return;
		const models = diffEditor.getModel?.();
		diffEditor.dispose();
		models?.original?.dispose();
		models?.modified?.dispose();
		diffEditor = null;
	}

	// Monaco pesa: si carica solo quando c'e' davvero un diff da mostrare, come
	// fa gia' l'editor (che resta l'unica altra superficie a usare il diff).
	$effect(() => {
		const current = result;
		const host = diffHost;
		const token = ++mountToken;
		if (!current || !host) {
			disposeDiff();
			diffLoading = false;
			diffError = null;
			return;
		}
		let cancelled = false;
		diffLoading = true;
		diffError = null;
		void (async () => {
			try {
				const mod = await import('#lib/editor/monaco.ts');
				if (cancelled || token !== mountToken) return;
				mod.initMonaco();
				const original = current.left.content ?? '';
				const modified = current.right.content ?? '';
				const path = current.right.resolved ?? current.right.requestedRel;
				const instance = mod.createDiffEditorInstance(
					host,
					original,
					modified,
					mod.languageForFile(path, modified),
					true
				);
				if (cancelled || token !== mountToken) {
					const models = instance.getModel?.();
					instance.dispose();
					models?.original?.dispose();
					models?.modified?.dispose();
					return;
				}
				diffEditor = instance;
				diffLoading = false;
			} catch (cause) {
				if (cancelled || token !== mountToken) return;
				diffError = cause instanceof Error ? cause.message : String(cause);
				diffLoading = false;
			}
		})();
		return () => {
			cancelled = true;
			disposeDiff();
		};
	});

	function pickVariant(which: 'left' | 'right', value: string): void {
		if (!value) return;
		void copyCompare.chooseVariant(which, value);
	}
</script>

{#snippet sideCard(side: CompareSide, which: 'left' | 'right')}
	<div class="compare-side" class:blocked={side.state !== 'ok'}>
		<div class="compare-side-head">
			<span class="compare-side-tag">{which === 'left' ? m.compare_left() : m.compare_right()}</span>
			<span class="compare-side-machine">{side.copy.name}</span>
		</div>
		<div class="compare-side-branch">
			{side.branch ? m.compare_branch({ branch: side.branch }) : m.compare_branch_unknown()}
		</div>
		<div class="compare-side-path" title={side.resolved ?? side.requestedRel}>
			{side.resolved ?? side.requestedRel}
		</div>
		{#if side.dirty}
			<p class="compare-dirty">{m.compare_dirty()}</p>
		{/if}
		{#if side.state !== 'ok'}
			<p class="compare-status" role={side.state === 'error' ? 'alert' : 'status'} title={side.detail ?? undefined}>
				{statusText(side)}
			</p>
			{#if side.state === 'case' || side.state === 'ambiguous'}
				<label class="compare-variant">
					<span>{m.compare_choose_variant()}</span>
					<select
						class="ui-select"
						value=""
						disabled={loading}
						onchange={(event) => pickVariant(which, event.currentTarget.value)}
					>
						<option value="">{m.compare_choose_variant_placeholder()}</option>
						{#each variantChoices(side) as option (option)}
							<option value={option}>{option}</option>
						{/each}
					</select>
				</label>
				<p class="compare-hint">{m.compare_variant_hint()}</p>
			{/if}
		{:else if side.size !== null}
			<div class="compare-side-size">{formatSize(side.size)}</div>
		{/if}
	</div>
{/snippet}

{#snippet resultSide(side: CompareSide, tag: string)}
	<div class="compare-result-side">
		<span class="compare-result-tag">{tag}</span>
		<span class="compare-result-machine">{side.copy.name}</span>
		<span class="compare-result-branch">{side.branch ?? m.compare_branch_unknown()}</span>
		<span class="compare-result-path" title={side.resolved ?? side.requestedRel}>
			{side.resolved ?? side.requestedRel}
		</span>
		<span class="compare-result-size">{formatSize(side.size)}</span>
		{#if side.dirty}
			<span class="compare-result-dirty" title={m.compare_dirty()}>{m.compare_dirty_short()}</span>
		{/if}
	</div>
{/snippet}

<Dialog
	open={copyCompare.open}
	title={m.compare_title()}
	onClose={() => { if (!copyCompare.comparing) copyCompare.close(); }}
	size="full"
	flush
	class="compare-dialog"
	initialFocus="button.compare-submit"
>
	{#snippet body()}
		<div class="compare-shell">
			{#if !result}
				<div class="compare-setup">
					<p class="compare-sub">{m.compare_subtitle()}</p>
					{#if !copyCompare.leftCopy || copyCompare.candidates.length === 0}
						<p class="compare-empty">{m.compare_no_other()}</p>
					{:else}
						<div class="compare-pick">
							<label class="compare-pick-label" for="compare-right-copy">{m.compare_with()}</label>
							<select
								id="compare-right-copy"
								class="ui-select"
								value={copyCompare.rightProjectId ?? ''}
								disabled={loading}
								onchange={(event) => void copyCompare.selectRight(event.currentTarget.value)}
							>
								{#each copyCompare.candidates as candidate (candidate.projectId)}
									<option value={candidate.projectId}>
										{candidate.name}{candidate.online || candidate.local ? '' : ` · ${m.compare_offline()}`}
									</option>
								{/each}
							</select>
							<span class="compare-rel" title={copyCompare.rel}>{copyCompare.rel}</span>
						</div>

						{#if copyCompare.error}
							<p class="compare-error" role="alert">{copyCompare.error}</p>
						{/if}

						{#if !left || !right}
							<p class="compare-loading" role="status">{m.compare_loading()}</p>
						{:else}
							<div class="compare-sides">
								{@render sideCard(left, 'left')}
								{@render sideCard(right, 'right')}
							</div>

							{#if plan.requiresBranchAck}
								<div class="compare-ack-box">
									<p class="compare-warn">
										{#if plan.branchDiffers}
											{m.compare_branch_diff({
												left: left.copy.name,
												leftBranch: left.branch ?? '',
												right: right.copy.name,
												rightBranch: right.branch ?? ''
											})}
										{:else if !left.branch}
											{m.compare_branch_unknown_machine({ machine: left.copy.name })}
										{:else}
											{m.compare_branch_unknown_machine({ machine: right.copy.name })}
										{/if}
									</p>
									<label class="compare-ack">
										<input
											type="checkbox"
											checked={copyCompare.branchAcknowledged}
											onchange={(event) => copyCompare.acknowledgeBranch(event.currentTarget.checked)}
										/>
										<span>{m.compare_branch_ack()}</span>
									</label>
								</div>
							{/if}
						{/if}
					{/if}
				</div>
			{:else}
				<div class="compare-result">
					<div class="compare-result-head">
						{@render resultSide(result.left, m.compare_left())}
						{@render resultSide(result.right, m.compare_right())}
					</div>
					<div class="compare-diff-wrap">
						{#if diffLoading}
							<div class="compare-diff-loading" role="status">{m.compare_loading_diff()}</div>
						{/if}
						{#if diffError}
							<p class="compare-error compare-diff-error" role="alert">{m.compare_diff_failed({ error: diffError })}</p>
						{/if}
						<div class="compare-diff-host" bind:this={diffHost}></div>
					</div>
				</div>
			{/if}
		</div>
	{/snippet}
	{#snippet footer()}
		{#if result}
			<button type="button" class="ui-button ui-button-ghost" onclick={() => copyCompare.close()}>
				{m.common_close()}
			</button>
		{:else}
			<button type="button" class="ui-button ui-button-ghost" disabled={copyCompare.comparing} onclick={() => copyCompare.close()}>
				{m.common_cancel()}
			</button>
			<button
				type="button"
				class="ui-button ui-button-primary compare-submit"
				disabled={!plan.canCompare || loading || Boolean(copyCompare.error)}
				onclick={() => void copyCompare.confirm()}
			>
				{copyCompare.comparing ? m.compare_loading_both() : m.compare_action()}
			</button>
		{/if}
	{/snippet}
</Dialog>

<style>
	.compare-shell {
		height: 100%;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.compare-setup {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: var(--space-4);
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.compare-sub {
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
	.compare-empty {
		margin: 0;
		padding: 14px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink-muted);
		font-size: var(--text-body);
	}
	.compare-pick {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.compare-pick-label {
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
	.compare-pick select {
		max-width: 280px;
	}
	.compare-rel {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
	}
	.compare-sides {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-3);
	}
	.compare-side {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		min-width: 0;
	}
	.compare-side.blocked {
		border-color: color-mix(in oklch, var(--warn) 35%, var(--line));
	}
	.compare-side-head {
		display: flex;
		align-items: baseline;
		gap: 6px;
		flex-wrap: wrap;
	}
	.compare-side-tag {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		letter-spacing: 0.02em;
		text-transform: uppercase;
	}
	.compare-side-machine {
		color: var(--ink);
		font-size: var(--text-body);
		font-weight: 560;
	}
	.compare-side-branch {
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
	.compare-side-path {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
	}
	.compare-side-size {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}
	.compare-dirty {
		margin: 2px 0 0;
		padding: 5px 7px;
		border-radius: var(--radius-sm);
		background: color-mix(in oklch, var(--warn) 13%, var(--bg-raised));
		color: var(--ink);
		font-size: var(--text-caption);
		line-height: 1.4;
	}
	.compare-status {
		margin: 2px 0 0;
		color: var(--ink);
		font-size: var(--text-caption);
		line-height: 1.4;
	}
	.compare-variant {
		display: flex;
		flex-direction: column;
		gap: 3px;
		margin-top: 4px;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
	.compare-variant select {
		width: 100%;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
	}
	.compare-hint {
		margin: 0;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		line-height: 1.4;
	}
	.compare-ack-box {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px 10px;
		border: 1px solid color-mix(in oklch, var(--warn) 32%, var(--line));
		border-radius: var(--radius-md);
		background: color-mix(in oklch, var(--warn) 8%, var(--bg-raised));
	}
	.compare-warn {
		margin: 0;
		color: var(--ink);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
	.compare-ack {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		align-self: flex-start;
		color: var(--ink);
		font-size: var(--text-caption);
		cursor: pointer;
	}
	.compare-loading {
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-body);
	}
	.compare-error {
		margin: 0;
		padding: 7px 9px;
		border: 1px solid color-mix(in oklch, var(--danger) 35%, var(--line));
		border-radius: var(--radius-md);
		background: color-mix(in oklch, var(--danger) 9%, var(--bg-raised));
		color: var(--ink);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
	.compare-result {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.compare-result-head {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-3);
		padding: 8px var(--space-3);
		border-bottom: 1px solid var(--line);
		background: var(--bg-raised);
	}
	.compare-result-side {
		display: flex;
		align-items: baseline;
		gap: 6px;
		min-width: 0;
		font-size: var(--text-caption);
	}
	.compare-result-tag {
		flex: none;
		color: var(--ink-faint);
		text-transform: uppercase;
		letter-spacing: 0.02em;
	}
	.compare-result-machine {
		flex: none;
		color: var(--ink);
		font-weight: 560;
	}
	.compare-result-branch {
		flex: none;
		color: var(--ink-muted);
	}
	.compare-result-path {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-muted);
		font-family: var(--font-mono);
	}
	.compare-result-size {
		flex: none;
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}
	.compare-result-dirty {
		flex: none;
		padding: 1px 5px;
		border-radius: var(--radius-full);
		background: color-mix(in oklch, var(--warn) 16%, var(--bg-sunken));
		color: var(--ink);
		font-size: var(--text-caption);
	}
	.compare-diff-wrap {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.compare-diff-host {
		flex: 1;
		min-height: 0;
		width: 100%;
		height: 100%;
	}
	.compare-diff-loading {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		background: color-mix(in oklch, var(--bg-base) 78%, transparent);
		color: var(--ink-muted);
		font-size: var(--text-body);
		z-index: 1;
	}
	.compare-diff-error {
		margin: var(--space-3);
		z-index: 2;
	}
	@media (max-width: 720px) {
		.compare-sides,
		.compare-result-head {
			grid-template-columns: 1fr;
		}
	}
</style>
