<script lang="ts">
	/**
	 * RAM-011: locale e remoto divergono. Studio non sceglie in silenzio:
	 * l'utente dice se ribasare o fare un merge commit.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';

	let {
		open,
		branch,
		upstream,
		ahead,
		behind,
		onChoose,
		onCancel
	}: {
		open: boolean;
		branch: string;
		upstream: string;
		ahead: number;
		behind: number;
		onChoose: (strategy: 'rebase' | 'merge') => void;
		onCancel: () => void;
	} = $props();
</script>

<ConfirmDialog
	{open}
	title={m.gitcol_pull_choice_title()}
	message={m.gitcol_pull_choice_body({ branch, upstream, ahead, behind })}
	confirmLabel={m.gitcol_pull_merge()}
	secondaryLabel={m.gitcol_pull_rebase()}
	cancelLabel={m.common_cancel()}
	onConfirm={() => onChoose('merge')}
	onSecondary={() => onChoose('rebase')}
	onCancel={onCancel}
/>
