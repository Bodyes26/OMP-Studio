<!--
  Collegare un telefono (R-REM-25): il codice lo genera questo computer, gia'
  abbinato al relay; la PWA lo inserisce.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { remoteStore, type PhoneCode } from '#lib/remote/remoteStore.svelte.ts';
	import { qrSvg } from '#lib/remote/qr.ts';
	import { IconCopy, IconLoader } from '#lib/icons.ts';
	import Countdown from './Countdown.svelte';

	let { onDone }: { onDone: (id: string, name: string) => void } = $props();

	let code = $state<PhoneCode | null>(null);
	let creating = $state(false);
	let copied = $state(false);
	let error = $state('');

	// I telefoni gia' abbinati: il primo che non c'era e' quello appena collegato.
	const known = new Set(untrack(() => remoteStore.status.clients.map((client) => client.id)));
	let knownReady = $state(false);
	let started = false;
	$effect(() => {
		void remoteStore.listPhones().then((list) => {
			for (const phone of list ?? []) known.add(phone.id);
			knownReady = true;
		});
		// Il codice compare appena si sceglie il telefono, come nella sezione di prima.
		if (started) return;
		started = true;
		void create();
	});
	$effect(() => {
		if (!knownReady) return;
		const fresh = remoteStore.status.clients.find((client) => !known.has(client.id));
		if (fresh) onDone(fresh.id, fresh.name);
	});

	async function create(): Promise<void> {
		if (creating) return;
		creating = true;
		error = '';
		code = null;
		try {
			// `null` con `actionError` compilato: non e' un successo senza corpo.
			const created = await remoteStore.createPhoneCode();
			if (created) code = created;
			else error = remoteStore.actionError ?? m.devices_generic_error();
		} finally {
			creating = false;
		}
	}

	async function copy(text: string): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => { copied = false; }, 1600);
		} catch {
			error = m.devices_copy_failed();
		}
	}
</script>

{#if code}
	{@const current = code}
	<div class="phone">
		<figure>
			<div class="qr">{@html qrSvg(current.url, { title: current.url })}</div>
			<figcaption class="dv-text">{m.stg_devices_phone_qr()}</figcaption>
		</figure>
		<div class="manual">
			<ol class="dv-steps">
				<li><b>1</b>{m.stg_devices_phone_step1({ address: current.url.replace(/^https?:\/\//, '') })}</li>
				<li><b>2</b>{m.stg_devices_phone_step2()}</li>
			</ol>
			<p class="dv-digits">{current.code}</p>
			<div class="dv-actions">
				<Countdown expiresAt={current.expiresAt} />
				<button type="button" class="ui-button ui-button-secondary" onclick={() => void copy(`${current.url}\n${current.code}`)}>
					<IconCopy />{copied ? m.devices_copied() : m.devices_copy_code_and_url()}
				</button>
				<button type="button" class="ui-button ui-button-ghost" disabled={creating} onclick={() => void create()}>{m.stg_devices_new_code()}</button>
			</div>
			<p class="dv-busy" role="status"><IconLoader class="dv-spin" />{m.stg_devices_phone_waiting()}</p>
		</div>
	</div>
{:else if creating}
	<p class="dv-busy" role="status"><IconLoader class="dv-spin" />{m.devices_generating()}</p>
{:else}
	<div><button type="button" class="ui-button ui-button-primary" onclick={() => void create()}>{m.devices_generate_code()}</button></div>
{/if}
{#if error}<p class="dv-error" role="alert">{error}</p>{/if}

<style>
	.phone { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
	figure { margin: 0; width: 168px; text-align: center; }
	.qr { display: flex; border-radius: var(--radius-md); overflow: hidden; }
	.qr :global(svg) { width: 100%; height: auto; }
	.manual { display: flex; flex-direction: column; gap: var(--space-3); flex: 1; min-width: 240px; }
	.dv-digits { margin: 0; }
</style>
