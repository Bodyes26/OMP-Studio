<script lang="ts">
	import Dialog from '#lib/ui/Dialog.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { machineAlertFeed } from '#lib/stores/machineAlertFeed.svelte.ts';
	import { trayUI, type TraySendSeed } from './trayActions.svelte.ts';
	import { trayStore } from './trayStore.svelte.ts';
	import { trayErrorText } from './trayText.ts';
	import {
		TRAY_MAX_BYTES,
		isPhotoFile,
		mimeForName,
		sanitizeTrayName,
		snippetName,
		utf8Bytes,
		validateTrayPayload,
		type TrayKind
	} from './tray.ts';
	import { IconFile, IconFileImage, IconFileText } from '#lib/icons.ts';

	let mode = $state<TrayKind>('file');
	let destination = $state('');
	let snippetText = $state('');
	let snippetFileName = $state('');
	let fileBytes = $state<Uint8Array | null>(null);
	let fileName = $state('');
	let fileMime = $state('');
	let photoBytes = $state<Uint8Array | null>(null);
	let photoName = $state('');
	let photoMime = $state('');
	let photoUrl = $state<string | null>(null);
	let loadingSource = $state(false);
	let sourceError = $state<string | null>(null);
	let sendError = $state<string | null>(null);
	let sending = $state(false);
	let initToken = 0;

	const peers = $derived(trayStore.peers(linkStore.status.peers));
	const destinationPeer = $derived(peers.find((peer) => peer.id === destination) ?? null);

	// All'apertura (o al cambio di seme dal menu file) si azzera il modulo e si
	// copia subito il contenuto: i byte inviati restano quelli di questo momento.
	$effect(() => {
		const open = trayUI.sendOpen;
		const seed = trayUI.sendSeed;
		const token = ++initToken;
		if (!open) {
			loadingSource = false;
			return;
		}
		snippetText = '';
		snippetFileName = snippetName();
		fileBytes = null;
		fileName = '';
		fileMime = '';
		photoBytes = null;
		photoName = '';
		photoMime = '';
		loadingSource = false;
		sourceError = null;
		sendError = null;
		sending = false;
		destination = '';
		mode = seed?.type === 'snippet' ? 'snippet' : seed?.type === 'photo' ? 'photo' : 'file';
		if (!seed) return;
		if (seed.type === 'snippet') {
			snippetText = seed.text;
		} else if (seed.type === 'file') {
			fileBytes = seed.bytes;
			fileName = sanitizeTrayName(seed.name, 'file');
			fileMime = seed.mimeType || mimeForName(seed.name);
		} else if (seed.type === 'photo') {
			photoBytes = seed.bytes;
			photoName = sanitizeTrayName(seed.name, 'photo');
			photoMime = seed.mimeType || mimeForName(seed.name);
		} else if (seed.type === 'project-file') {
			loadingSource = true;
			void (async () => {
				try {
					const raw = await invoke<ArrayBuffer>('file_read_bytes', {
						projectPath: seed.projectPath,
						rel: seed.rel
					}, { machine: seed.machine });
					if (token !== initToken) return;
					const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
					if (bytes.byteLength === 0) {
						sourceError = m.tray_source_empty();
					} else if (bytes.byteLength > TRAY_MAX_BYTES) {
						sourceError = m.tray_error_too_large();
					} else {
						fileBytes = bytes;
						fileName = sanitizeTrayName(seed.name, 'file');
						fileMime = mimeForName(seed.name);
					}
				} catch (cause) {
					if (token === initToken) sourceError = trayErrorText(cause);
				} finally {
					if (token === initToken) loadingSource = false;
				}
			})();
		}
	});

	// Prima macchina utile: si sceglie da sola finche' l'utente non ne sceglie
	// un'altra; se quella scelta sparisce si torna alla prima disponibile.
	$effect(() => {
		if (!trayUI.sendOpen) return;
		const available = peers;
		if (!available.some((peer) => peer.id === destination)) {
			destination = available[0]?.id ?? '';
		}
	});

	// Anteprima della foto scelta: URL blob revocato al cambio o alla chiusura.
	$effect(() => {
		const bytes = photoBytes;
		if (!bytes) {
			photoUrl = null;
			return;
		}
		const copy = new Uint8Array(bytes);
		const url = URL.createObjectURL(new Blob([copy.buffer], { type: photoMime || 'image/png' }));
		photoUrl = url;
		return () => URL.revokeObjectURL(url);
	});

	$effect(() => {
		// Cambiando scheda si nasconde l'errore della scheda precedente.
		void mode;
		sourceError = null;
		sendError = null;
	});

	interface SendContent {
		kind: TrayKind;
		name: string;
		mime: string;
		bytes: Uint8Array | null;
		size: number;
		error: string | null;
		loading: boolean;
	}

	const content: SendContent = $derived.by(() => {
		if (mode === 'snippet') {
			const bytes = utf8Bytes(snippetText);
			const invalid = validateTrayPayload('snippet', snippetFileName, bytes.byteLength);
			return {
				kind: 'snippet',
				name: snippetFileName,
				mime: 'text/plain;charset=utf-8',
				bytes: invalid ? null : bytes,
				size: bytes.byteLength,
				error: invalid === 'tray_empty' ? m.tray_source_empty() : invalid ? m.tray_error_too_large() : null,
				loading: false
			};
		}
		if (mode === 'photo') {
			const name = sanitizeTrayName(photoName || 'foto.png', 'photo');
			if (loadingSource) return { kind: 'photo', name, mime: photoMime, bytes: null, size: 0, error: null, loading: true };
			if (sourceError) return { kind: 'photo', name, mime: photoMime, bytes: null, size: 0, error: sourceError, loading: false };
			if (!photoBytes) return { kind: 'photo', name, mime: photoMime, bytes: null, size: 0, error: m.tray_source_missing(), loading: false };
			const invalid = validateTrayPayload('photo', name, photoBytes.byteLength);
			return {
				kind: 'photo',
				name,
				mime: photoMime || mimeForName(name),
				bytes: invalid ? null : photoBytes,
				size: photoBytes.byteLength,
				error: invalid === 'tray_empty' ? m.tray_source_empty() : invalid ? m.tray_error_too_large() : null,
				loading: false
			};
		}
		const name = sanitizeTrayName(fileName || 'file.bin', 'file');
		if (loadingSource) return { kind: 'file', name, mime: fileMime, bytes: null, size: 0, error: null, loading: true };
		if (sourceError) return { kind: 'file', name, mime: fileMime, bytes: null, size: 0, error: sourceError, loading: false };
		if (!fileBytes) return { kind: 'file', name, mime: fileMime, bytes: null, size: 0, error: m.tray_source_missing(), loading: false };
		const invalid = validateTrayPayload('file', name, fileBytes.byteLength);
		return {
			kind: 'file',
			name,
			mime: fileMime || mimeForName(name),
			bytes: invalid ? null : fileBytes,
			size: fileBytes.byteLength,
			error: invalid === 'tray_empty' ? m.tray_source_empty() : invalid ? m.tray_error_too_large() : null,
			loading: false
		};
	});

	const canSend = $derived(Boolean(destinationPeer && content.bytes && !content.error && !sending && !content.loading));

	async function fileFromInput(event: Event, target: 'file' | 'photo'): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		await acceptPickedFile(file, target);
	}

	async function acceptPickedFile(file: File, target: 'file' | 'photo'): Promise<void> {
		sourceError = null;
		if (file.size > TRAY_MAX_BYTES) {
			sourceError = m.tray_error_too_large();
			return;
		}
		if (target === 'photo' && !isPhotoFile(file.name, file.type)) {
			sourceError = m.tray_source_not_photo();
			return;
		}
		try {
			const bytes = new Uint8Array(await file.arrayBuffer());
			if (bytes.byteLength === 0) {
				sourceError = m.tray_source_empty();
				return;
			}
			const mime = file.type || mimeForName(file.name);
			if (target === 'photo') {
				photoBytes = bytes;
				photoName = sanitizeTrayName(file.name, 'photo');
				photoMime = mime;
			} else {
				fileBytes = bytes;
				fileName = sanitizeTrayName(file.name, 'file');
				fileMime = mime;
			}
		} catch (cause) {
			sourceError = m.tray_source_failed({ error: cause instanceof Error ? cause.message : String(cause) });
		}
	}

	async function handlePastedPhoto(event: ClipboardEvent): Promise<void> {
		if (mode !== 'photo') return;
		const items = Array.from(event.clipboardData?.items ?? []);
		const image = items.find((entry) => entry.type.startsWith('image/'));
		if (!image) return;
		const file = image.getAsFile();
		if (!file) return;
		event.preventDefault();
		await acceptPickedFile(file, 'photo');
	}

	async function confirmSend(): Promise<void> {
		const current = content;
		const peer = destinationPeer;
		if (!current.bytes || current.error || !peer || sending) return;
		sending = true;
		sendError = null;
		try {
			await trayStore.sendBytes(peer.id, current.name, current.kind, current.mime, current.bytes);
			machineAlertFeed.announce(m.tray_sent({ machine: peer.name, item: current.name }), 'info');
			trayUI.closeSend();
		} catch (cause) {
			sendError = trayErrorText(cause);
		} finally {
			sending = false;
		}
	}

	function previewExcerpt(): string {
		const text = snippetText.trim();
		if (!text) return '';
		return text.length > 280 ? `${text.slice(0, 280)}…` : text;
	}
</script>

<Dialog
	open={trayUI.sendOpen}
	title={m.tray_send_title()}
	onClose={() => { if (!sending) trayUI.closeSend(); }}
	class="tray-send"
	initialFocus="select.tray-destination"
>
	{#snippet body()}
		<div class="tray-tabs" role="group" aria-label={m.tray_source_label()}>
			<button type="button" class="ui-chip tray-tab" aria-pressed={mode === 'file'} onclick={() => (mode = 'file')}>
				{m.tray_kind_file()}
			</button>
			<button type="button" class="ui-chip tray-tab" aria-pressed={mode === 'snippet'} onclick={() => (mode = 'snippet')}>
				{m.tray_kind_snippet()}
			</button>
			<button type="button" class="ui-chip tray-tab" aria-pressed={mode === 'photo'} onclick={() => (mode = 'photo')}>
				{m.tray_kind_photo()}
			</button>
		</div>

		<label class="tray-field">
			<span>{m.tray_send_destination()}</span>
			<select class="ui-select tray-destination" bind:value={destination} disabled={sending || peers.length === 0}>
				{#if peers.length === 0}
					<option value="">{m.tray_send_no_peers_short()}</option>
				{:else}
					{#each peers as peer (peer.id)}
						<option value={peer.id}>{peer.name}</option>
					{/each}
				{/if}
			</select>
		</label>
		{#if peers.length === 0}
			<p class="tray-warning" role="status">{m.tray_send_no_peers()}</p>
		{/if}

		<div class="tray-source">
			{#if mode === 'file'}
				<div class="tray-source-head">
					<span class="tray-source-title">{m.tray_kind_file()}</span>
					<label class="ui-button ui-button-secondary ui-button-sm tray-pick">
						<IconFile /> {m.tray_choose_file()}
						<input type="file" hidden onchange={(event) => void fileFromInput(event, 'file')} />
					</label>
				</div>
				{#if content.loading}
					<p class="tray-muted" role="status">{m.tray_loading_source()}</p>
				{:else if content.error}
					<p class="tray-error" role="alert">{content.error}</p>
				{:else if content.bytes}
					<div class="tray-picked">
						<span class="tray-picked-name" title={content.name}>{content.name}</span>
						<span class="tray-picked-meta">{trayStore.bytes(content.size)}</span>
					</div>
				{:else}
					<p class="tray-muted">{m.tray_choose_file_hint()}</p>
				{/if}
			{:else if mode === 'snippet'}
				<div class="tray-source-head">
					<span class="tray-source-title">{m.tray_kind_snippet()}</span>
					<span class="tray-picked-meta">{m.tray_snippet_hint()}</span>
				</div>
				<textarea
					class="ui-input tray-snippet"
					rows="5"
					spellcheck="false"
					bind:value={snippetText}
					placeholder={m.tray_snippet_placeholder()}
					aria-label={m.tray_snippet_label()}
				></textarea>
				{#if sourceError}<p class="tray-error" role="alert">{sourceError}</p>{/if}
			{:else}
				<div class="tray-source-head">
					<span class="tray-source-title">{m.tray_kind_photo()}</span>
					<label class="ui-button ui-button-secondary ui-button-sm tray-pick">
						<IconFileImage /> {m.tray_choose_photo()}
						<input type="file" accept="image/*" hidden onchange={(event) => void fileFromInput(event, 'photo')} />
					</label>
				</div>
				{#if photoUrl}
					<div class="tray-photo-preview">
						<img src={photoUrl} alt={m.tray_photo_preview({ name: photoName || m.tray_kind_photo() })} />
					</div>
					<div class="tray-picked">
						<span class="tray-picked-name" title={photoName}>{photoName}</span>
						<span class="tray-picked-meta">{trayStore.bytes(content.size)}</span>
					</div>
				{:else}
					<!-- Zona d'incolla: un'immagine dagli appunti entra come foto. -->
					<div
						class="tray-paste-zone"
						role="button"
						tabindex="0"
						onpaste={(event) => void handlePastedPhoto(event)}
					>
						<IconFileImage />
						<span>{m.tray_paste_photo()}</span>
						<span class="tray-muted">{m.tray_paste_hint()}</span>
					</div>
				{/if}
				{#if sourceError}<p class="tray-error" role="alert">{sourceError}</p>{/if}
			{/if}
		</div>

		<div class="tray-summary">
			<span class="tray-summary-label">{m.tray_send_contents()}</span>
			<span class="tray-summary-line">
				{#if content.kind === 'snippet'}
					<IconFileText /> {content.name} · {trayStore.bytes(content.size)}
					{#if previewExcerpt()}<span class="tray-excerpt">{previewExcerpt()}</span>{/if}
				{:else if content.kind === 'photo'}
					<IconFileImage /> {content.name} · {trayStore.bytes(content.size)}
				{:else}
					<span class="tray-summary-file">{content.name} · {trayStore.bytes(content.size)}</span>
				{/if}
			</span>
			<span class="tray-limit">{m.tray_send_limits()}</span>
		</div>
		{#if sendError}<p class="tray-error" role="alert">{sendError}</p>{/if}
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-ghost" disabled={sending} onclick={() => trayUI.closeSend()}>
			{m.common_cancel()}
		</button>
		<button type="button" class="ui-button ui-button-primary" disabled={!canSend} onclick={() => void confirmSend()}>
			{sending
				? m.tray_sending()
				: destinationPeer
					? m.tray_send_confirm({ machine: destinationPeer.name })
					: m.tray_send_confirm_short()}
		</button>
	{/snippet}
</Dialog>

<style>
	:global(.dialog-surface.tray-send) {
		max-width: 560px;
	}
	.tray-tabs {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
	}
	.tray-tab {
		border-radius: var(--radius-full);
	}
	.tray-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
	.tray-destination {
		width: 100%;
	}
	.tray-warning {
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
	.tray-source {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
	}
	.tray-source-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
	}
	.tray-source-title {
		color: var(--ink);
		font-size: var(--text-label);
		font-weight: 550;
	}
	.tray-pick {
		cursor: pointer;
	}
	.tray-picked {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 8px;
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		font-size: var(--text-caption);
	}
	.tray-picked-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-family: var(--font-mono);
	}
	.tray-picked-meta {
		flex: none;
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
	}
	.tray-muted {
		margin: 0;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
	.tray-error {
		margin: 0;
		padding: 6px 8px;
		border: 1px solid color-mix(in oklch, var(--danger) 35%, var(--line));
		border-radius: var(--radius-md);
		background: color-mix(in oklch, var(--danger) 9%, var(--bg-raised));
		color: var(--ink);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
	.tray-snippet {
		width: 100%;
		height: auto;
		min-height: 110px;
		padding: 8px;
		resize: vertical;
		line-height: 1.45;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
	}
	.tray-photo-preview {
		display: grid;
		place-items: center;
		max-height: 190px;
		overflow: hidden;
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
	}
	.tray-photo-preview img {
		max-width: 100%;
		max-height: 190px;
		object-fit: contain;
	}
	.tray-paste-zone {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 18px 10px;
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		text-align: center;
		outline: none;
	}
	.tray-paste-zone:focus-visible {
		border-color: var(--brand);
		box-shadow: 0 0 0 1px var(--brand);
	}
	.tray-summary {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 8px 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		font-size: var(--text-caption);
	}
	.tray-summary-label {
		color: var(--ink-muted);
		font-weight: 550;
	}
	.tray-summary-line {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
		color: var(--ink);
		--icon-size: 13px;
	}
	.tray-summary-file {
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}
	.tray-excerpt {
		color: var(--ink-muted);
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}
	.tray-limit {
		color: var(--ink-faint);
		line-height: 1.4;
	}
</style>
