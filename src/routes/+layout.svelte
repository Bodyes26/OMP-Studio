<script lang="ts">
	import '../app.css';
	import { themeStore } from '#lib/stores/theme.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { installContextMenuHandling } from '#lib/contextMenu.svelte.ts';
	import ContextMenu from '#lib/components/ContextMenu.svelte';
	import { installStudioLogCapture } from '#lib/diagnostics/capture.svelte.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { windowLabel } from '#lib/stores/windowBridge.ts';
	import { perfMark } from '#lib/perf.ts';

	let { children } = $props();

	// PF-0.1: prima riga dell'interfaccia. `performance.now()` parte con la
	// navigazione della WebView, cosi' le tappe successive si leggono come
	// distanze da qui.
	perfMark('boot', 'layout mount');

	// Prima di tutto: un errore durante l'avvio dei pannelli va gia' registrato.
	installStudioLogCapture();

	// Prima di qualunque pannello: il guscio deve nascere gia' del colore
	// giusto, senza un fotogramma con i token di default.
	themeStore.init();
	// Le personalizzazioni del guscio (barra, editor, terminale, default dei
	// task) vanno lette prima che i pannelli si disegnino: gli store che ne
	// dipendono attendono la stessa promessa memoizzata.
	void settingsStore.init();
	i18n.initialize();
	// La Companion non usa linkStore: nella finestra nascosta di prewarm
	// aprirebbe tre IPC e listener di rete inutili (PERF-020).
	if (windowLabel !== 'companion') void linkStore.initialize();

	// La preferenza persistita governa Paraglide senza ricaricare la WebView:
	// cambiare lingua non deve interrompere RPC, terminali o sessioni in corso.
	$effect(() => {
		i18n.setPreference(settingsStore.general.language);
	});

	// Un unico listener sopprime il menu nativo della WebView e inoltra il
	// click alle superfici con menu tematizzato: input, Monaco, xterm e file tree.
	$effect(() => installContextMenuHandling());

	// Sincronizza l'attributo data-animations sull'elemento radice per il controllo globale CSS
	$effect(() => {
		if (typeof document !== 'undefined') {
			document.documentElement.dataset.animations = settingsStore.accessibility.animations ? 'true' : 'false';
			document.documentElement.dataset.meters = settingsStore.appearance.meterStyle;
		}
	});

</script>

{@render children()}

<ContextMenu />
