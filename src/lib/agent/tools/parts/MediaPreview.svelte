<!--
  Anteprima di un file audio, video, immagine o 3D generato da omp.

  I byte si leggono solo quando la card entra a schermo: riaprire una chat con
  molti video non deve caricarli tutti. La scena 3D esiste solo finche' si vede.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconFile, IconFileImage, IconFileModel, IconFileMusic, IconFileVideo } from '#lib/icons.ts';
	import ContentCard from '../../components/ContentCard.svelte';
	import { agentUiHooks } from '../../ui-context';
	import { mediaExtension, mediaMime, type MediaKind } from '../media';
	import { baseName } from '../types';
	import ToolFileHeader from './ToolFileHeader.svelte';

	let {
		path,
		kind,
		origin = null
	}: {
		path: string;
		kind: MediaKind | null;
		origin?: string | null;
	} = $props();

	const ICONS = { audio: IconFileMusic, video: IconFileVideo, image: IconFileImage, model: IconFileModel };
	const { readMedia } = agentUiHooks();
	const name = $derived(baseName(path));
	const showsBody = $derived(kind !== null && readMedia !== undefined);

	let frame = $state<HTMLElement | null>(null);
	let stage = $state<HTMLElement | null>(null);
	let onScreen = $state(false);
	let seen = $state(false);
	let bytes = $state.raw<ArrayBuffer | null>(null);
	let url = $state<string | null>(null);
	let error = $state<string | null>(null);

	$effect(() => {
		const node = frame;
		if (!node) return;
		const observer = new IntersectionObserver(([entry]) => {
			onScreen = entry.isIntersecting;
			if (onScreen) seen = true;
		});
		observer.observe(node);
		return () => observer.disconnect();
	});

	$effect(() => {
		const file = path;
		if (!seen || !readMedia) return;
		let cancelled = false;
		let created: string | null = null;
		bytes = null;
		url = null;
		error = null;
		readMedia(file).then(
			(data) => {
				if (cancelled) return;
				if (kind === 'model') {
					bytes = data;
					return;
				}
				created = URL.createObjectURL(new Blob([data], { type: mediaMime(file) }));
				url = created;
			},
			(reason: unknown) => {
				if (!cancelled) error = reason instanceof Error ? reason.message : String(reason);
			}
		);
		return () => {
			cancelled = true;
			if (created) URL.revokeObjectURL(created);
		};
	});

	$effect(() => {
		const host = stage;
		const data = bytes;
		if (!host || !data || !onScreen) return;
		let disposed = false;
		let dispose = () => {};
		// Import differito: `three` pesa troppo per l'avvio e quasi nessuna chat lo usa.
		import('../modelScene')
			.then(({ mountModel }) => (disposed ? undefined : mountModel(host, data, mediaExtension(path))))
			.then((release) => {
				if (!release) return;
				if (disposed) release();
				else dispose = release;
			})
			.catch((reason: unknown) => {
				console.warn('Anteprima 3D non riuscita:', reason);
				if (!disposed) unsupported();
			});
		return () => {
			disposed = true;
			dispose();
		};
	});

	function unsupported() {
		error = m.media_preview_unsupported();
	}
</script>

<ContentCard icon={kind ? ICONS[kind] : IconFile}>
	{#snippet heading()}
		<span class="file"><ToolFileHeader {path} full={false} {origin} /></span>
	{/snippet}
	{#if showsBody}
		<div class="media {kind}" class:message={error !== null} bind:this={frame}>
			{#if error}
				<p role="status">{error}</p>
			{:else if kind === 'model' && bytes}
				<div class="stage" role="img" aria-label={m.media_preview_model({ name })} title={m.media_preview_model({ name })} bind:this={stage}></div>
			{:else if !url}
				<p role="status">{m.media_preview_loading()}</p>
			{:else if kind === 'audio'}
				<audio controls preload="metadata" src={url} aria-label={m.media_preview_audio({ name })} onerror={unsupported}></audio>
			{:else if kind === 'video'}
				<!-- svelte-ignore a11y_media_has_caption -->
				<video controls playsinline preload="metadata" src={url} aria-label={m.media_preview_video({ name })} onerror={unsupported}></video>
			{:else}
				<img src={url} alt={name} onerror={unsupported} />
			{/if}
		</div>
	{/if}
</ContentCard>

<style>
	.file {
		display: flex;
		flex: 1 1 160px;
		min-width: 0;
	}

	/* Altezze fisse gia' prima del caricamento: la chat non salta quando arriva il file. */
	.media {
		display: grid;
		place-items: center;
		padding: var(--space-2);
		min-width: 0;
	}

	.media.audio {
		min-height: 54px;
	}

	.media.video,
	.media.image,
	.media.model {
		height: 300px;
	}

	.media.message {
		height: auto;
		min-height: 54px;
	}

	audio {
		width: 100%;
	}

	video,
	img {
		max-width: 100%;
		max-height: 100%;
		min-height: 0;
		border-radius: var(--radius-md);
	}

	img {
		object-fit: contain;
	}

	.stage {
		width: 100%;
		height: 100%;
		min-height: 0;
		overflow: hidden;
		cursor: grab;
	}

	.stage:active {
		cursor: grabbing;
	}

	p {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--ink-muted);
		text-align: center;
	}
</style>
