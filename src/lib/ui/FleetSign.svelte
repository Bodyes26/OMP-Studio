<!--
  Segni di flotta dei subagenti (GRA-010): la forma dice lo stato, il colore lo
  ripete. Senza `label` e' decorativo: lo stato va scritto accanto.
-->
<script lang="ts">
	export type FleetState = 'running' | 'pending' | 'completed' | 'failed' | 'aborted';

	let { status, label, size = 12 }: { status: FleetState; label?: string; size?: number } = $props();
</script>

<svg
	class="sign {status}"
	width={size}
	height={size}
	viewBox="0 0 12 12"
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
>
	{#if status === 'running'}
		<circle cx="6" cy="6" r="4" fill="currentColor" />
	{:else if status === 'completed'}
		<path d="M2.5 6.5l2.4 2.4L9.6 3.4" fill="none" stroke="currentColor" stroke-width="1.6" />
	{:else if status === 'failed'}
		<path d="M6 2l4.5 8h-9z" fill="currentColor" />
	{:else if status === 'aborted'}
		<path d="M3 6h6" fill="none" stroke="currentColor" stroke-width="1.6" />
	{:else}
		<circle cx="6" cy="6" r="3.3" fill="none" stroke="currentColor" stroke-width="1.5" />
	{/if}
</svg>

<style>
	.sign { display: block; flex: none; color: var(--ink-faint); }
	.running { color: var(--brand-ink); }
	.completed { color: var(--success); }
	.failed { color: var(--danger); }
</style>
