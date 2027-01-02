<!--
  «Aggiungi» (R-MI-52): un percorso guidato al posto della mappa. Computer
  (R-MI-53…55), telefono (R-REM-25) e, quando serve, il server di collegamento.
-->
<script module lang="ts">
	export interface Wizard {
		/** Vuoto: si sceglie cosa collegare. */
		kind: '' | 'computer' | 'phone' | 'server';
		/** Server gia' preparato: si chiedono solo indirizzo e codice. */
		have?: boolean;
		/** Cosa si voleva collegare prima di dover preparare il server. */
		next?: 'computer' | 'phone';
	}
</script>

<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import { IconArrowLeft, IconCheck, IconChevronRight, IconMonitor, IconPhone, IconServer } from '#lib/icons.ts';
	import AddComputer, { type ComputerStep } from './AddComputer.svelte';
	import AddPhone from './AddPhone.svelte';
	import ServerGuide, { type ServerSeed } from './ServerGuide.svelte';
	import ServerJoin from './ServerJoin.svelte';

	let { wizard = $bindable(), onShow }: {
		wizard: Wizard | null;
		/** Chiude il percorso sul dettaglio di un dispositivo. */
		onShow: (id: string) => void;
	} = $props();

	let how = $state<ComputerStep>('');
	let step = $state(0);
	let seed = $state<ServerSeed | null>(null);
	let done = $state<{ id: string; name: string; kind: 'computer' | 'phone' } | null>(null);
	let joined = $state(false);

	const title = $derived.by(() => {
		switch (wizard?.kind) {
			case 'server': return wizard.have ? m.stg_devices_join_title() : m.stg_devices_guide_title();
			case 'phone': return m.stg_devices_phone_wiz_title();
			case 'computer': return m.stg_devices_computer_title();
			default: return m.stg_devices_pick_title();
		}
	});

	function back(): void {
		if (!wizard) return;
		if (wizard.kind === 'computer' && how !== '') how = '';
		else if (wizard.kind === 'server' && !wizard.have && step > 0) step -= 1;
		else if (wizard.kind === '' || wizard.kind === 'server') wizard = null;
		else wizard = { kind: '' };
	}

	function open(next: Wizard): void {
		how = '';
		step = 0;
		seed = null;
		done = null;
		joined = false;
		wizard = next;
	}

	function prepareServer(have: boolean): void {
		const next = wizard?.kind === 'computer' || wizard?.kind === 'phone' ? wizard.kind : undefined;
		open({ kind: 'server', have, next });
	}
</script>

<div class="dv-wizard">
	{#if done}
		<span class="ok"><IconCheck /></span>
		<h4 role="status">{m.stg_devices_done_title({ name: done.name })}</h4>
		<p class="dv-text">{done.kind === 'computer' ? m.stg_devices_done_computer() : m.stg_devices_done_phone()}</p>
		<div class="dv-actions">
			<button type="button" class="ui-button ui-button-secondary" onclick={() => onShow(done!.id)}>
				{done.kind === 'computer' ? m.stg_devices_done_choose() : m.stg_devices_done_details()}
			</button>
			<button type="button" class="ui-button ui-button-primary" onclick={() => (wizard = null)}>{m.stg_devices_done()}</button>
		</div>
	{:else if joined}
		<span class="ok"><IconCheck /></span>
		<h4 role="status">{m.stg_devices_joined_title()}</h4>
		<p class="dv-text">{m.stg_devices_joined_text()}</p>
		<div class="dv-actions">
			<button type="button" class="ui-button" class:ui-button-primary={wizard?.next !== 'computer'} class:ui-button-secondary={wizard?.next === 'computer'} onclick={() => open({ kind: 'phone' })}>
				<IconPhone />{m.stg_devices_phone_wiz_title()}
			</button>
			<button type="button" class="ui-button" class:ui-button-primary={wizard?.next === 'computer'} class:ui-button-secondary={wizard?.next !== 'computer'} onclick={() => open({ kind: 'computer' })}>
				<IconMonitor />{m.stg_devices_computer_title()}
			</button>
			<button type="button" class="ui-button ui-button-ghost" onclick={() => (wizard = null)}>{m.stg_devices_later()}</button>
		</div>
	{:else if wizard}
		<div class="dv-actions">
			<button type="button" class="ui-button ui-button-ghost" onclick={back}><IconArrowLeft />{m.stg_devices_back()}</button>
			<h4>{title}</h4>
		</div>

		{#if wizard.kind === ''}
			<div class="dv-cards">
				<button type="button" class="dv-card" onclick={() => open({ kind: 'computer' })}>
					<IconMonitor /><strong>{m.stg_devices_pick_computer()}</strong><span>{m.stg_devices_pick_computer_text()}</span><IconChevronRight />
				</button>
				<button type="button" class="dv-card" onclick={() => open({ kind: 'phone' })}>
					<IconPhone /><strong>{m.stg_devices_pick_phone()}</strong><span>{m.stg_devices_pick_phone_text()}</span><IconChevronRight />
				</button>
			</div>
		{:else if wizard.kind === 'computer'}
			{#if how === '' && !remoteStore.status.relayUrl && !linkStore.status.relayUrl}
				<div class="dv-need">
					<IconServer />
					<div><strong>{m.stg_devices_need_title()}</strong><p class="dv-text">{m.stg_devices_need_computer()}</p></div>
				</div>
				<div class="dv-actions">
					<button type="button" class="ui-button ui-button-secondary" onclick={() => prepareServer(true)}>{m.stg_devices_server_have()}</button>
					<button type="button" class="ui-button ui-button-secondary" onclick={() => prepareServer(false)}>{m.stg_devices_server_prepare()}</button>
				</div>
			{/if}
			<AddComputer bind:how onDone={(id, name) => { done = { id, name, kind: 'computer' }; }} />
		{:else if wizard.kind === 'phone'}
			{#if remoteStore.status.paired}
				<AddPhone onDone={(id, name) => { done = { id, name, kind: 'phone' }; }} />
			{:else}
				<div class="dv-need">
					<IconServer />
					<div><strong>{m.stg_devices_need_title()}</strong><p class="dv-text">{m.stg_devices_need_phone()}</p></div>
				</div>
				<div class="dv-actions">
					<button type="button" class="ui-button ui-button-secondary" onclick={() => prepareServer(true)}>{m.stg_devices_server_have()}</button>
					<button type="button" class="ui-button ui-button-primary" onclick={() => prepareServer(false)}>{m.stg_devices_server_prepare()}</button>
				</div>
			{/if}
		{:else if wizard.have}
			<ServerJoin {seed} onJoined={() => { joined = true; }} />
		{:else}
			<ServerGuide
				bind:step
				onNext={(next) => { seed = next; wizard = { ...wizard!, have: true }; }}
				onJoined={() => { joined = true; }}
			/>
		{/if}
	{/if}
</div>

<style>
	.ok { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 50%; background: var(--bg-raised); color: var(--success); --icon-size: 20px; }
</style>
