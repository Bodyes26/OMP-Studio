<!--
  Finestra staccata di Studio Design (SD-014). Rust la apre con
  `design_window_open` e tiene progetto, macchina e design per la sua
  etichetta: la pagina li chiede con `design_window_args`. Versioni e note
  stanno nell'archivio, non nella finestra: staccare non perde nulla.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { emit, invoke, isTauri, listen, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import ProjectScope from '#lib/backend/ProjectScope.svelte';
	import DesignSurface from '#lib/design/DesignSurface.svelte';

	interface DesignWindowArgs {
		projectPath: string;
		machine: string | null;
		designId: string | null;
		projectId: string | null;
		laneId: string | null;
		title: string;
	}

	let args = $state<DesignWindowArgs | null>(null);
	let missing = $state(false);
	let revision = $state(0);

	const toChat = (text: string) => emit('studio-design-to-chat', { projectId: args?.projectId, laneId: args?.laneId, text });

	/** Senza schede, il design scelto si mostra in questa finestra. */
	function follow(id: string, name: string) {
		if (!args) return;
		args.designId = id;
		args.title = name;
	}

	// `<title>` non arriva alla barra della finestra: il titolo nativo va detto.
	$effect(() => {
		const title = args?.title;
		if (title && isTauri()) void getCurrentWindow().setTitle(`Studio Design · ${title}`);
	});

	$effect(() => {
		void invoke<DesignWindowArgs | null>('design_window_args').then(
			(value) => {
				args = value;
				missing = !value;
			},
			() => (missing = true)
		);
		// Staccare di nuovo dallo stesso progetto riporta qui il design scelto.
		const unlisten = listen<DesignWindowArgs>('design-window://args', (event) => {
			args = event.payload;
			revision += 1;
		});
		return () => void unlisten.then((stop) => stop());
	});
</script>

<svelte:head><title>Studio Design{args ? ` · ${args.title}` : ''}</title></svelte:head>

<main class="design-window">
	{#if args}
		{#key `${args.machine ?? LOCAL_MACHINE}:${args.projectPath}`}
			<ProjectScope machine={args.machine ?? LOCAL_MACHINE}>
				<DesignSurface onToChat={args.projectId && args.laneId ? toChat : undefined} projectPath={args.projectPath} designId={args.designId} {revision} detached onDesignChange={follow} />
			</ProjectScope>
		{/key}
	{:else if missing}
		<p class="empty">{m.design_window_missing()}</p>
	{/if}
</main>

<style>
	.design-window {
		width: 100vw;
		height: 100vh;
		background: var(--bg-sunken);
		color: var(--ink);
		font-family: var(--font-ui);
	}

	.empty {
		padding: var(--space-6);
		color: var(--ink-muted);
	}
</style>
