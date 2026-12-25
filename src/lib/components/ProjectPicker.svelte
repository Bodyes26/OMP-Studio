<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { projectStore, joinProjectPath, normalizeProjectPath, type ProjectColorMode } from '#lib/stores/projects.svelte.ts';
	import type { BrowseListing } from '#lib/stores/pathBrowser.ts';
	import type { PathBrowserSelection } from '#lib/stores/pathBrowser.svelte.ts';
	import { githubStore, type GithubRemoteRepo, type DetectedGithubRemote } from '#lib/stores/github.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { trapFocus } from '#lib/focusTrap.ts';
	import { IconGithub, IconFolderOpen, IconPlus, IconGlobe, IconLock, IconArrowLeft } from '#lib/icons.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { trackUsage } from '#lib/usage/track.ts';
	import type { RemoteFolderList } from '$remote-protocol';
	import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
	import { provenance, copyDivergence, machineName } from '#lib/stores/projectMachines.svelte.ts';
	import {
		buildPickerEntries,
		filterPickerEntries,
		folderName,
		pickerKey,
		preferredClosedCopy,
		type PickerCopy,
		type PickerEntry,
		type PickerGroup,
		type PickerSource
	} from '#lib/stores/pickerEntries.ts';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import PathBrowser from '#lib/ui/PathBrowser.svelte';

	let { open = false, onClose } = $props<{ open?: boolean; onClose?: () => void }>();

	interface Candidate {
		name: string;
		path: string;
		githubRemote?: DetectedGithubRemote;
		customName?: string;
		label?: string | null;
		hue?: number;
		colorMode?: ProjectColorMode;
	}

	let candidates = $state<Candidate[]>([]);
	/**
	 * Cartelle delle altre istanze collegate, una voce per macchina. Arrivano
	 * dalla stessa azione che usa Studio Remote (`list_project_folders`), quindi
	 * comprendono i progetti noti all'altra macchina ma non aperti in barra.
	 */
	let machineFolders = $state<{ id: string; name: string; folders: RemoteFolderList['folders'] }[]>([]);
	/** Per macchina: elenco in lettura, arrivato, oppure nessuna risposta (TM-6). */
	let machineFolderState = $state<Record<string, 'loading' | 'ok' | 'error'>>({});
	/**
	 * Apertura in corso su un'altra macchina (TM-8): la riga resta in attesa
	 * finche' il progetto compare nello stato dell'host, non fino alla risposta
	 * del solo comando.
	 */
	let pendingOpen = $state<{ machineId: string; path: string; key: string } | null>(null);
	let openErrors = $state<Record<string, string>>({});
	/** Cartella remota scelta nello sfogliatore: attesa ed errore si vedono li'. */
	let browsedKey = $state<string | null>(null);
	let openTimer: number | null = null;

	function openKey(machineId: string, path: string): string {
		return `${machineId}\u0000${path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()}`;
	}

	function sameMachinePath(candidate: string | null | undefined, path: string): boolean {
		if (!candidate) return false;
		const fold = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
		return fold(candidate) === fold(path);
	}

	function openErrorFor(entry: PickerEntry): string | null {
		for (const copy of entry.copies) {
			if (copy.state === 'open') continue;
			const errorText = openErrors[openKey(copy.machineId, copy.path)];
			if (errorText) return errorText;
		}
		return null;
	}
	let error = $state<string | null>(null);
	let query = $state('');
	let index = $state(0);
	let inputEl = $state<HTMLInputElement | null>(null);
	let rowsEl = $state<HTMLElement | null>(null);
	let isCloning = $state(false);
	let cloningName = $state<string | null>(null);
	let cloneError = $state<string | null>(null);

	// Seconda e terza schermata dello stesso palette: creazione di un progetto
	// vuoto e sfoglio della cartella da aprire (COM-013).
	let view = $state<'list' | 'new' | 'browse'>('list');
	type NewVisibility = 'local' | 'public' | 'private';
	let newName = $state('');
	let newVisibility = $state<NewVisibility>('local');
	let isCreating = $state(false);
	let createError = $state<string | null>(null);
	let newNameEl = $state<HTMLInputElement | null>(null);

	const openKeys = $derived(
		new Set(
			projectStore.projects
				.filter((p) => !p.external && (!p.machineId || p.machineId === LOCAL_MACHINE))
				.flatMap((p) => (p.canonicalProjectPath ? [p.canonicalProjectPath] : []))
				.map((path) => path.toLowerCase())
		)
	);

	const unopenedCandidates = $derived(
		candidates.filter((c) => !openKeys.has(c.path.toLowerCase()))
	);

	const availableRemoteRepos = $derived.by(() => {
		if (!githubStore.status.authenticated) return [];

		const localFolderNames = new Set(candidates.map((c) => c.name.toLowerCase()));
		const localGithubSlugs = new Set(
			githubStore.localRemotes.map((r) => r.fullName.toLowerCase())
		);

		const notLocal = githubStore.remoteRepos.filter((r) => {
			const slug = r.fullName.toLowerCase();
			const name = r.name.toLowerCase();
			return !localGithubSlugs.has(slug) && !localFolderNames.has(name);
		});

		const q = query.trim().toLowerCase();
		return q
			? notLocal.filter(
					(r) =>
						r.name.toLowerCase().includes(q) ||
						r.fullName.toLowerCase().includes(q) ||
						r.description?.toLowerCase().includes(q)
				)
			: notLocal;
	});

	/** Macchine da filtrare: vuoto = tutte (R-MI-21). */
	let machineFilter = $state<string[]>([]);
	const filterMachines = $derived([
		{ id: LOCAL_MACHINE, name: machineName(LOCAL_MACHINE), local: true, online: true },
		...linkStore.status.peers.map((peer) => ({ id: peer.id, name: peer.name, local: false, online: peer.online }))
	]);

	/** Righe «in lettura…» / «non ha risposto» della sezione Altrove (TM-6). */
	const machineReadRows = $derived(
		filterMachines
			.filter((machine) => !machine.local)
			.map((machine) => ({ id: machine.id, name: machine.name, state: machineFolderState[machine.id] ?? null }))
			.filter((row) => row.state === 'loading' || row.state === 'error')
	);

	function repoOfPath(path: string | null | undefined): string | null {
		if (!path) return null;
		return githubStore.upstreamByPath[normalizeProjectPath(path).toLowerCase()]?.repoSlug ?? null;
	}

	/** Tessere della barra: una voce per gruppo di copie, tutte aperte. */
	const tileSources = $derived(
		projectOrder.unified
			.filter((p) => p.canonicalProjectPath && !p.labDraft && !p.external)
			.map((p) => {
				const view = provenance(p);
				const repo = view.copies.map((copy) => repoOfPath(copy.project.canonicalProjectPath)).find(Boolean) ?? null;
				return {
					id: p.id,
					key: pickerKey(repo, folderName(p.canonicalProjectPath!)),
					name: p.name,
					label: p.label,
					hue: p.colorMode === 'custom' ? p.hue : null,
					diverged: view.kind === 'copies' && copyDivergence(p) !== null,
					copies: view.copies.map((copy): PickerCopy => ({
						machineId: copy.machineId,
						machineName: copy.name,
						local: copy.local,
						online: copy.online,
						state: 'open',
						path: copy.project.canonicalProjectPath ?? '',
						projectId: copy.project.id
					}))
				};
			})
	);

	/**
	 * Aperti su un'altra macchina ma non in questa barra: le tessere nascoste
	 * (R-MI-20) e quelle che il riepilogo dell'host non ha ancora portato.
	 */
	const elsewhereSources = $derived.by((): PickerSource[] => {
		const sources: PickerSource[] = [];
		const shown = new Set<string>(projectStore.projects.map((p) => p.id));
		for (const [machine, snapshot] of Object.entries(linkStore.hosts)) {
			const peer = linkStore.machineFor(machine);
			const folders = machineFolders.find((entry) => entry.id === machine)?.folders ?? [];
			for (const host of snapshot.projects) {
				const id = `${machine}::${host.id}`;
				if (host.external || host.labDraft || !host.canonicalProjectPath || shown.has(id)) continue;
				const folder = folders.find((candidate) => candidate.openProjectId === host.id);
				sources.push({
					key: pickerKey(folder?.repo, folderName(host.canonicalProjectPath)),
					name: host.name,
					label: host.label,
					copy: {
						machineId: machine,
						machineName: peer?.name ?? machine,
						local: false,
						online: peer?.online ?? false,
						state: 'open',
						path: host.canonicalProjectPath,
						projectId: id
					}
				});
			}
		}
		return sources;
	});

	/** Cartelle note ma chiuse, qui e sulle altre macchine. */
	const closedSources = $derived.by((): PickerSource[] => {
		const local = unopenedCandidates.map((c): PickerSource => ({
			key: pickerKey(c.githubRemote?.fullName, c.name),
			name: c.customName || c.name,
			label: c.label ?? null,
			hue: c.colorMode === 'custom' ? (c.hue ?? null) : null,
			copy: { machineId: LOCAL_MACHINE, machineName: machineName(LOCAL_MACHINE), local: true, online: true, state: 'closed', path: c.path }
		}));
		const remote = machineFolders.flatMap((machine) =>
			machine.folders
				.filter((folder) => !folder.openProjectId)
				.map((folder): PickerSource => ({
					key: pickerKey(folder.repo, folder.name),
					name: folder.name,
					copy: { machineId: machine.id, machineName: machine.name, local: false, online: linkStore.machineFor(machine.id)?.online ?? false, state: 'closed', path: folder.path }
				}))
		);
		return [...local, ...remote];
	});

	const GROUPS: PickerGroup[] = ['window', 'elsewhere', 'closed'];
	// La composizione delle voci non dipende dalla ricerca: si rifa' solo
	// quando cambiano le sorgenti, non a ogni tasto (PERF-020).
	const builtEntries = $derived(buildPickerEntries(tileSources, elsewhereSources, closedSources));
	const filteredEntries = $derived(
		filterPickerEntries(builtEntries, new Set(machineFilter), query)
	);
	const entries = $derived(GROUPS.flatMap((group) => filteredEntries.filter((entry) => entry.group === group)));
	// Indice di ogni riga calcolato una volta: niente `indexOf` O(N) per riga.
	const groupedEntries = $derived.by(() => {
		const byGroup: Record<PickerGroup, Array<{ entry: PickerEntry; itemIndex: number }>> = {
			window: [],
			elsewhere: [],
			closed: []
		};
		entries.forEach((entry, index) => byGroup[entry.group].push({ entry, itemIndex: 1 + index }));
		return byGroup;
	});

	function groupLabel(group: PickerGroup): string {
		return group === 'window'
			? m.project_picker_group_window()
			: group === 'elsewhere'
				? m.project_picker_group_elsewhere()
				: m.project_picker_group_closed();
	}

	type SelectableItem =
		| { type: 'new' }
		| { type: 'entry'; entry: PickerEntry }
		| { type: 'remote'; repo: GithubRemoteRepo; remoteIndex: number }
		| { type: 'browse' };

	const allItems = $derived.by((): SelectableItem[] => {
		const items: SelectableItem[] = [{ type: 'new' }];
		for (const entry of entries) items.push({ type: 'entry', entry });
		availableRemoteRepos.forEach((repo, remoteIndex) => {
			items.push({ type: 'remote', repo, remoteIndex });
		});
		items.push({ type: 'browse' });
		return items;
	});

	const browseItemIndex = $derived(1 + entries.length + availableRemoteRepos.length);

	const selectedIndex = $derived(Math.max(0, Math.min(index, allItems.length - 1)));

	// La voce scelta con le frecce deve restare visibile: l'elenco e' piu' alto
	// della palette e senza questo la selezione finirebbe fuori dallo schermo.
	$effect(() => {
		// Da chiuso la palette non deve restare agganciata a tutta la catena
		// delle voci (provenance, copie, filtri): si iscrive solo da aperta.
		if (!open) return;
		void selectedIndex;
		const container = rowsEl;
		if (!container) return;
		container
			.querySelector<HTMLElement>('.row.sel, .entry-row.sel')
			?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	function toggleMachineFilter(id: string) {
		machineFilter = machineFilter.includes(id) ? machineFilter.filter((other) => other !== id) : [...machineFilter, id];
		index = 0;
	}

	/**
	 * Apre una copia: torna alla tessera se è in barra, rimette in barra una
	 * tessera nascosta, apre la cartella chiusa sulla sua macchina.
	 */
	async function openCopy(copy: PickerCopy) {
		if (copy.state === 'open' && copy.projectId) {
			if (projectStore.isHiddenRemote(copy.projectId)) {
				projectStore.showRemote(copy.projectId);
				const snapshot = linkStore.hosts[copy.machineId];
				if (snapshot) projectStore.syncRemoteProjects(copy.machineId, copy.machineName, snapshot);
			}
			if (projectStore.projects.some((p) => p.id === copy.projectId)) projectStore.setActive(copy.projectId);
			onClose?.();
			return;
		}
		if (copy.local) {
			projectStore.openProject(copy.path);
			trackUsage('project_open', { projectPath: copy.path });
			onClose?.();
			return;
		}
		await openRemoteFolder(copy.machineId, copy.path);
	}

	async function openEntry(entry: PickerEntry) {
		if (entry.group === 'window' && entry.tileId) {
			projectStore.setActive(entry.tileId);
			onClose?.();
			return;
		}
		const target = entry.group === 'elsewhere'
			? entry.copies.find((copy) => copy.state === 'open')
			: preferredClosedCopy(entry);
		if (target) await openCopy(target);
	}

	/**
	 * Una macchina irraggiungibile o con troppa latenza non blocca l'elenco
	 * locale: la sua sezione dice che non ha risposto, senza sparire di colpo.
	 * I risultati gia' noti restano finche' non arriva il nuovo elenco (TM-6).
	 */
	async function loadMachineFolders() {
		const peers = linkStore.status.peers.filter((peer) => peer.online && peer.compatible);
		if (peers.length === 0) return;
		const loading: Record<string, 'loading' | 'ok' | 'error'> = { ...machineFolderState };
		for (const peer of peers) loading[peer.id] = 'loading';
		machineFolderState = loading;
		const results = await Promise.allSettled(peers.map(async (peer) => {
			const list = await linkStore.command<RemoteFolderList>(peer.id, { kind: 'list_project_folders' });
			return { id: peer.id, name: peer.name, folders: list.folders };
		}));
		const next: Record<string, 'loading' | 'ok' | 'error'> = { ...machineFolderState };
		const kept = machineFolders.slice();
		results.forEach((result, index) => {
			const peer = peers[index];
			if (!peer) return;
			if (result.status === 'fulfilled') {
				const value = result.value;
				const at = kept.findIndex((entry) => entry.id === peer.id);
				if (at === -1) kept.push(value);
				else kept[at] = value;
				next[peer.id] = 'ok';
			} else {
				next[peer.id] = 'error';
			}
		});
		machineFolders = kept;
		machineFolderState = next;
	}

	/**
	 * Apre la cartella sull'altra macchina: la riga dice «in apertura» e la
	 * palette resta aperta finche' la tessera arriva dal riepilogo dell'host.
	 * Un secondo clic durante l'attesa non ripete il comando.
	 */
	async function openRemoteFolder(machineId: string, path: string) {
		const key = openKey(machineId, path);
		if (pendingOpen?.key === key) return;
		if (openTimer !== null) window.clearTimeout(openTimer);
		if (openErrors[key]) {
			const next = { ...openErrors };
			delete next[key];
			openErrors = next;
		}
		pendingOpen = { machineId, path, key };
		const request = pendingOpen;
		try {
			await linkStore.command(machineId, { kind: 'open_project', path });
		} catch (e) {
			if (pendingOpen !== request) return;
			pendingOpen = null;
			openErrors = { ...openErrors, [key]: m.tm_picker_open_failed({ error: String(e) }) };
			return;
		}
		if (pendingOpen !== request) return;
		openTimer = window.setTimeout(() => {
			openTimer = null;
			if (pendingOpen !== request) return;
			pendingOpen = null;
			openErrors = { ...openErrors, [key]: m.tm_picker_open_timeout({ machine: machineName(machineId) }) };
		}, 20_000);
	}

	// La tessera provvisoria diventa reale quando il progetto compare nei
	// progetti della finestra (snapshot remoto), non appena il comando risponde.
	$effect(() => {
		const pending = pendingOpen;
		if (!open || !pending) return;
		const found = projectStore.projects.find(
			(project) => project.machineId === pending.machineId && sameMachinePath(project.canonicalProjectPath, pending.path)
		);
		if (!found) return;
		if (openTimer !== null) {
			window.clearTimeout(openTimer);
			openTimer = null;
		}
		pendingOpen = null;
		projectStore.setActive(found.id);
		onClose?.();
	});

	async function loadCandidates() {
		error = null;
		if (!projectStore.projectRoot) {
			candidates = [];
			return;
		}
		try {
			const [listing, remotes] = await Promise.all([
				// Lo stesso elenco dello sfogliatore: niente lettura ad hoc della
				// cartella, cosi' le voci chiuse e il browse vedono le stesse cose.
				invoke<BrowseListing>('fs_browse', { path: projectStore.projectRoot, mode: 'folders' }),
				githubStore.detectLocalRemotes(projectStore.projectRoot)
			]);

			const remotesByPath = new Map<string, DetectedGithubRemote>();
			for (const r of remotes) {
				remotesByPath.set(r.path.toLowerCase().replace(/\\/g, '/'), r);
			}

			candidates = listing.entries
				.filter((e) => e.isDir && !e.hidden)
				.map((e) => {
					const fullPath = e.path;
					const normalizedKey = fullPath.toLowerCase().replace(/\\/g, '/');
					const meta = projectStore.getProjectMetadata(fullPath);
					return {
						name: e.name,
						path: fullPath,
						githubRemote: remotesByPath.get(normalizedKey),
						customName: meta?.name && meta.name !== e.name ? meta.name : undefined,
						label: meta?.label ?? null,
						hue: meta?.hue,
						colorMode: meta?.colorMode
					};
				});
		} catch (e) {
			candidates = [];
			error = String(e);
		}
	}

	// Il reset dipende solo da `open`: letture tracciate qui dentro (es. `inputEl`,
	// che diventa null quando la lista si smonta passando a `view = 'new'`)
	// rieseguirebbero l'effetto riportando subito la vista a 'list'.
	$effect(() => {
		if (!open) return;
		untrack(() => {
			view = 'list';
			createError = null;
			query = '';
			index = 0;
			cloneError = null;
			void loadCandidates();
			void loadMachineFolders();
			if (githubStore.status.authenticated) {
				void githubStore.loadRemoteRepos();
			}
		});
		// Esc annulla la navigazione locale, non il comando gia' ricevuto dall'host.
		return () => {
			pendingOpen = null;
			window.clearTimeout(openTimer ?? undefined);
			openTimer = null;
		};
	});

	// Il fuoco segue la vista: l'input giusto esiste solo dopo il montaggio
	$effect(() => {
		if (!open) return;
		(view === 'new' ? newNameEl : inputEl)?.focus();
	});

	function openNewProject() {
		newName = query.trim();
		newVisibility = 'local';
		createError = null;
		view = 'new';
	}

	async function createProject() {
		if (isCreating) return;
		const name = newName.trim();
		if (!name) {
			createError = m.project_picker_name_required();
			return;
		}
		isCreating = true;
		createError = null;
		try {
			const path = await invoke<string>('project_create_new', {
				parentDir: projectStore.projectRoot,
				name,
				visibility: newVisibility,
				useSsh: settingsStore.github.cloneProtocol === 'ssh'
			});
			projectStore.openProject(path);
			if (newVisibility !== 'local') void githubStore.detectLocalRemotes();
			onClose?.();
		} catch (e) {
			createError = String(e);
		} finally {
			isCreating = false;
		}
	}

	function onNewKeydown(e: KeyboardEvent) {
		if (e.isComposing) return;
		if (e.key === 'Enter') {
			e.preventDefault();
			void createProject();
		}
	}

	async function pickItem(item: SelectableItem) {
		if (item.type === 'new') {
			openNewProject();
		} else if (item.type === 'entry') {
			await openEntry(item.entry);
		} else if (item.type === 'remote') {
			await handleCloneAndOpen(item.repo);
		} else if (item.type === 'browse') {
			openBrowser();
		}
	}

	async function handleCloneAndOpen(repo: GithubRemoteRepo) {
		if (isCloning) return;
		isCloning = true;
		cloningName = repo.fullName;
		cloneError = null;
		try {
			const targetUrl =
				settingsStore.github.cloneProtocol === 'ssh' && repo.sshUrl ? repo.sshUrl : repo.url;
			await githubStore.cloneRepo(targetUrl);
			onClose?.();
		} catch (e) {
			cloneError = m.project_picker_clone_failed({ error: String(e) });
		} finally {
			isCloning = false;
			cloningName = null;
		}
	}

	function openBrowser() {
		error = null;
		browsedKey = null;
		view = 'browse';
	}

	/**
	 * La scelta arriva dallo sfogliatore incorporato: una cartella di questa
	 * macchina si apre come sempre, una del PC abbinato passa dal comando
	 * instradato `open_project` del collegamento (COM-013).
	 */
	async function openBrowsed(selection: PathBrowserSelection) {
		const path = selection.paths[0];
		if (!path) return;
		if (selection.machine === LOCAL_MACHINE) {
			projectStore.openProject(path);
			trackUsage('project_open', { projectPath: path });
			onClose?.();
			return;
		}
		browsedKey = openKey(selection.machine, path);
		await openRemoteFolder(selection.machine, path);
	}

	function onKeydown(e: KeyboardEvent) {
		// Durante la composizione di un IME frecce e Invio appartengono al testo.
		if (e.isComposing) return;
		const total = allItems.length;

		if (e.key === 'ArrowDown') {
			e.preventDefault();
			index = selectedIndex >= total - 1 ? 0 : selectedIndex + 1;
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			index = selectedIndex <= 0 ? total - 1 : selectedIndex - 1;
		} else if (e.key === 'Home' && !query && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
			// Con del testo nella ricerca Home/End appartengono al cursore
			// dell'input: intercettarli impedirebbe di selezionare il testo.
			e.preventDefault();
			index = 0;
		} else if (e.key === 'End' && !query && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
			e.preventDefault();
			index = total - 1;
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const currentItem = allItems[selectedIndex];
			if (currentItem) void pickItem(currentItem);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			onClose?.();
		}
	}

	function openSettingsGithub() {
		settingsStore.openSection('github');
		onClose?.();
	}
</script>

{#snippet highlight(text: string, q: string)}
	{#if !q.trim()}
		{text}
	{:else}
		{@const lowerQ = q.trim().toLowerCase()}
		{@const lowerText = text.toLowerCase()}
		{@const idx = lowerText.indexOf(lowerQ)}
		{#if idx === -1}
			{text}
		{:else}
			{text.slice(0, idx)}<mark class="highlight-char">{text.slice(idx, idx + lowerQ.length)}</mark>{text.slice(idx + lowerQ.length)}
		{/if}
	{/if}
{/snippet}

{#if open}
	<button
		type="button"
		class="backdrop"
		onclick={() => onClose?.()}
		aria-label={m.project_picker_close_aria()}
		tabindex="-1"
	></button>
	<div
		class="palette"
		role="dialog"
		aria-modal="true"
		aria-label={m.project_picker_dialog_aria()}
		use:trapFocus={{ onEscape: () =>
			view === 'new' && !isCreating
				? (view = 'list')
				: view === 'browse'
					? (view = 'list')
					: onClose?.() }}
	>
		{#if view === 'new'}
			<div class="new-form">
				<div class="new-title">
					<button
						type="button"
						class="back-btn"
						onclick={() => (view = 'list')}
						disabled={isCreating}
						aria-label={m.project_picker_back_aria()}
					>
						<IconArrowLeft />
					</button>
					<span>{m.project_picker_new_title()}</span>
				</div>

				<label class="field-label" for="new-project-name">{m.project_picker_name_label()}</label>
				<input
					id="new-project-name"
					class="name-input"
					bind:this={newNameEl}
					bind:value={newName}
					onkeydown={onNewKeydown}
					placeholder={m.project_picker_name_placeholder()}
					spellcheck="false"
					autocomplete="off"
					disabled={isCreating}
				/>
				<div class="field-hint font-mono">
					{joinProjectPath(projectStore.projectRoot, newName.trim() || '…')}
				</div>

				<div class="field-label">{m.project_picker_repository_label()}</div>
				<div class="seg" role="radiogroup" aria-label={m.project_picker_visibility_aria()}>
					<button
						type="button"
						role="radio"
						aria-checked={newVisibility === 'local'}
						class:on={newVisibility === 'local'}
						onclick={() => (newVisibility = 'local')}
						disabled={isCreating}
					>
						<IconFolderOpen /> {m.project_picker_visibility_local()}
					</button>
					<button
						type="button"
						role="radio"
						aria-checked={newVisibility === 'public'}
						class:on={newVisibility === 'public'}
						onclick={() => (newVisibility = 'public')}
						disabled={isCreating || !githubStore.status.authenticated}
					>
						<IconGlobe /> {m.project_picker_visibility_public()}
					</button>
					<button
						type="button"
						role="radio"
						aria-checked={newVisibility === 'private'}
						class:on={newVisibility === 'private'}
						onclick={() => (newVisibility = 'private')}
						disabled={isCreating || !githubStore.status.authenticated}
					>
						<IconLock /> {m.project_picker_visibility_private()}
					</button>
				</div>
				{#if !githubStore.status.authenticated}
					<div class="field-hint">
						{m.project_picker_github_connect_before()}
						<button type="button" class="link-btn" onclick={openSettingsGithub}>{m.project_picker_github_connect_link()}</button>.
					</div>
				{:else if newVisibility !== 'local'}
					<div class="field-hint">
						{m.project_picker_github_create_before()} <code>origin</code>{m.project_picker_github_create_after()}
					</div>
				{/if}

				{#if createError}
					<div class="error" role="alert">{createError}</div>
				{/if}

				<div class="new-actions">
					<button type="button" class="btn-secondary" onclick={() => (view = 'list')} disabled={isCreating}>
						{m.project_picker_cancel()}
					</button>
					<button type="button" class="btn-primary" onclick={createProject} disabled={isCreating || !newName.trim()}>
						{#if isCreating}<span class="spinner" aria-hidden="true"></span>{/if}
						{isCreating ? m.project_picker_creating() : m.project_picker_create()}
					</button>
				</div>
			</div>
		{:else if view === 'browse'}
			<div class="browse-view">
				<div class="browse-head">
					<button type="button" class="browse-back" onclick={() => (view = 'list')}>
						<IconArrowLeft /> {m.project_picker_back_recent()}
					</button>
				</div>
				{#if error}
					<div class="error" role="alert">{error}</div>
				{/if}
				{#if browsedKey && pendingOpen?.key === browsedKey}
					<span class="machine-tag pending" role="status">
						<span class="spinner-small" aria-hidden="true"></span>{m.tm_picker_open_pending()}
					</span>
				{:else if browsedKey && openErrors[browsedKey]}
					<div class="error" role="alert">{openErrors[browsedKey]}</div>
				{/if}
				<PathBrowser
					mode="folders"
					startPath={projectStore.projectRoot}
					actionLabel={m.project_picker_open_as_project()}
					height={320}
					onSelect={(selection) => void openBrowsed(selection)}
					onCancel={() => (view = 'list')}
				/>
			</div>
		{:else}
		<div class="search-head">
			<input
				bind:this={inputEl}
				bind:value={query}
				oninput={() => (index = 0)}
				onkeydown={onKeydown}
				placeholder={m.project_picker_search_all_placeholder()}
				aria-label={m.project_picker_search_aria()}
				role="combobox"
				aria-autocomplete="list"
				aria-expanded="true"
				aria-controls="project-picker-rows"
				aria-activedescendant={`picker-item-${selectedIndex}`}
				spellcheck="false"
				disabled={isCloning}
			/>
		</div>

		{#if isCloning}
			<div class="cloning-banner" role="status">
				<span class="spinner" aria-hidden="true"></span>
				<span>{m.project_picker_cloning_before()} <strong>{cloningName}</strong> {m.project_picker_cloning_after()}</span>
				<button type="button" class="clone-cancel" onclick={() => void githubStore.cancelClone()}>{m.project_picker_clone_cancel()}</button>
			</div>
		{/if}

		{#if cloneError}
			<div class="error" role="alert">{cloneError}</div>
		{/if}

		<div class="rows" id="project-picker-rows" role="listbox" aria-label={m.project_picker_list_aria()} bind:this={rowsEl}>
			{#if error}
				<div class="error" role="alert">{m.project_picker_read_failed({ root: projectStore.projectRoot, error: String(error) })}</div>
			{/if}

			<button
				type="button"
				id="picker-item-0"
				class="row new-row"
				class:sel={selectedIndex === 0}
				role="option"
				aria-selected={selectedIndex === 0}
				onmouseenter={() => (index = 0)}
				onclick={() => pickItem({ type: 'new' })}
				disabled={isCloning}
			>
				<span class="row-icon"><IconPlus /></span>
				<span class="name">{query.trim() ? m.project_picker_create_named({ name: query.trim() }) : m.project_picker_new_ellipsis()}</span>
				<span class="path">{m.project_picker_empty_folder_in({ root: projectStore.projectRoot })}</span>
			</button>
			<div class="section-divider"></div>

			<!-- Un elenco solo per tutte le macchine, in tre gruppi (R-MI-21, F23). -->
			{#if filterMachines.length > 1}
				<div class="machine-filters" role="group" aria-label={m.project_picker_list_aria()}>
					{#each filterMachines as machine (machine.id)}
						<button
							type="button"
							class="machine-filter"
							class:offline={!machine.online}
							aria-pressed={machineFilter.includes(machine.id)}
							aria-label={m.project_picker_machine_filter_aria({ machine: machine.name })}
							onclick={() => toggleMachineFilter(machine.id)}
						>
							<MachineGlyph kind={machine.local ? 'here' : machine.online ? 'remote' : 'offline'} size={11} />
							{machine.name}
						</button>
					{/each}
				</div>
			{/if}

			{#if entries.length === 0}
				<div class="empty-row">{m.project_picker_group_none()}</div>
			{/if}
			{#each GROUPS as group (group)}
				{@const groupEntries = groupedEntries[group]}
				{@const statusRows = group === 'elsewhere' ? machineReadRows : []}
				{#if groupEntries.length > 0 || statusRows.length > 0}
					<div class="section-label"><span>{groupLabel(group)} · {groupEntries.length}</span></div>
					{#if group === 'elsewhere'}
						{#each statusRows as row (row.id)}
							<div class="machine-load-row" class:error={row.state === 'error'} role="status">
								{#if row.state === 'loading'}
									<span class="spinner-small" aria-hidden="true"></span>
									<span>{m.tm_picker_machine_reading({ machine: row.name })}</span>
								{:else}
									<span>{m.tm_picker_machine_no_answer({ machine: row.name })}</span>
								{/if}
							</div>
						{/each}
					{/if}
					{#each groupEntries as { entry, itemIndex } (entry.key)}
						{@const isSelected = selectedIndex === itemIndex}
						{@const entryOpenError = openErrorFor(entry)}
						<div
							id={`picker-item-${itemIndex}`}
							class="row entry-row"
							class:sel={isSelected}
							role="option"
							tabindex="-1"
							aria-selected={isSelected}
							aria-label={`${entry.name} - ${entry.copies.map((copy) => copy.machineName).join(', ')}`}
							onmouseenter={() => (index = itemIndex)}
							onclick={() => void openEntry(entry)}
							onkeydown={(event) => { if (event.key === 'Enter') void openEntry(entry); }}
						>
							<span class="entry-code" style={entry.hue !== null ? `--proj-hue: ${entry.hue}` : undefined}>{entry.label ?? entry.name.slice(0, 2).toUpperCase()}</span>
							<span class="name">{@render highlight(entry.name, query)}</span>
							{#if entry.diverged}<span class="entry-diverged">{m.project_picker_diverged()}</span>{/if}
							<span class="entry-machines">
								{#each entry.copies as copy (copy.machineId)}
									{@const copyKey = openKey(copy.machineId, copy.path)}
									{#if pendingOpen?.key === copyKey}
										<span class="machine-tag pending" role="status">
											<span class="spinner-small" aria-hidden="true"></span>{m.tm_picker_open_pending()}
										</span>
									{:else if copy.state === 'closed' && copy.online}
										<button
											type="button"
											class="machine-tag closed"
											title={m.project_picker_open_on({ machine: copy.machineName })}
											aria-label={m.project_picker_open_on({ machine: copy.machineName })}
											disabled={pendingOpen !== null}
											onclick={(event) => { event.stopPropagation(); void openCopy(copy); }}
										>
											<MachineGlyph kind={copy.local ? 'here' : 'remote'} size={11} />{copy.machineName}
										</button>
									{:else}
										<span class="machine-tag" class:open={copy.state === 'open' && copy.online} class:offline={!copy.online}>
											<MachineGlyph kind={copy.local ? 'here' : copy.online ? 'remote' : 'offline'} size={11} />{copy.machineName}
										</span>
									{/if}
								{/each}
							</span>
						</div>
						{#if entryOpenError}
							<div class="open-error" role="alert">{entryOpenError}</div>
						{/if}
					{/each}
				{/if}
			{/each}

			<div class="section-divider"></div>
			<div class="section-label">
				<span class="with-icon"><IconGithub /> {m.project_picker_github_section()}</span>
				{#if githubStore.status.authenticated}
					<span class="section-hint">{m.project_picker_github_section_hint()}</span>
				{/if}
			</div>

			{#if !githubStore.status.authenticated}
				<div class="gh-connect-prompt">
					<span>{m.project_picker_github_connect_prompt()}</span>
					<button type="button" class="btn-connect-gh" onclick={openSettingsGithub}>
						{m.project_picker_github_configure()}
					</button>
				</div>
			{:else if githubStore.isLoadingRepos && availableRemoteRepos.length === 0}
				<div class="loading-row">
					<span class="spinner-small" aria-hidden="true"></span>
					<span>{m.project_picker_github_loading()}</span>
				</div>
			{:else if availableRemoteRepos.length === 0}
				<div class="empty-row">
					{query.trim()
						? m.project_picker_github_no_match()
						: m.project_picker_github_all_local()}
				</div>
			{:else}
				{#each availableRemoteRepos as r, j (r.fullName)}
					{@const itemIndex = 1 + entries.length + j}
					{@const isSelected = selectedIndex === itemIndex}
					<button
						type="button"
						id={`picker-item-${itemIndex}`}
						class="row remote-row"
						class:sel={isSelected}
						role="option"
						aria-selected={isSelected}
						aria-label={m.project_picker_clone_aria({ name: r.fullName })}
						onmouseenter={() => (index = itemIndex)}
						onclick={() => pickItem({ type: 'remote', repo: r, remoteIndex: j })}
						disabled={isCloning}
					>
						<span class="row-icon gh-icon"><IconGithub /></span>
						<span class="name font-mono">{@render highlight(r.name, query)}</span>
						{#if r.isPrivate}
							<span class="badge private-badge" title={m.project_picker_private_title()}>{m.project_picker_private_badge()}</span>
						{/if}
						{#if r.description}
							<span class="repo-desc" title={r.description}>{@render highlight(r.description, query)}</span>
						{/if}
					</button>
				{/each}
			{/if}

			<div class="section-divider"></div>
			<button
				type="button"
				id={`picker-item-${browseItemIndex}`}
				class="row browse"
				class:sel={selectedIndex === browseItemIndex}
				role="option"
				aria-selected={selectedIndex === browseItemIndex}
				aria-label={m.project_picker_browse_other_aria()}
				onmouseenter={() => (index = browseItemIndex)}
				onclick={() => pickItem({ type: 'browse' })}
				disabled={isCloning}
			>
				<span class="name">{m.project_picker_browse_btn()}</span>
				<span class="path">{m.ui_projectpicker_apri_una_cartella_fuori_da_fcbd()} {projectStore.projectRoot}</span>
			</button>
		</div>
		{/if}
	</div>
{/if}

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-backdrop);
		background: transparent;
		border: none;
		padding: 0;
		cursor: default;
	}

	.palette {
		position: fixed;
		top: 64px;
		left: 50%;
		translate: -50% 0;
		width: min(620px, calc(100vw - 32px));
		max-height: calc(100vh - 120px);
		background: var(--bg-overlay);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		z-index: var(--z-dialog);
		display: flex;
		flex-direction: column;
		overflow: hidden;
		color: var(--ink);
		animation: rv-lift-in var(--dur-menu) var(--ease-reveal) backwards;
		--blur: 3px;
	}

	.search-head {
		border-bottom: 1px solid var(--line);
		transition: border-color var(--dur-fast) var(--ease-out);
	}

	/* Fuoco della ricerca: una sola riga d'accento, non un riquadro. */
	.search-head:focus-within {
		border-bottom-color: var(--brand);
	}

	input {
		width: 100%;
		background: transparent;
		border: none;
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-md);
		padding: var(--space-3) var(--space-4);
		outline: none;
		box-sizing: border-box;
		caret-color: var(--ink);
	}

	input::placeholder {
		color: var(--ink-faint);
	}

	.cloning-banner {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-4);
		background: color-mix(in srgb, var(--brand) 15%, transparent);
		border-bottom: 1px solid color-mix(in srgb, var(--brand) 30%, transparent);
		font-size: var(--text-sm);
		color: var(--ink);
	}

	.clone-cancel {
		margin-left: auto;
		padding: 2px var(--space-2);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm, 4px);
		background: transparent;
		color: var(--ink);
		font: inherit;
		cursor: pointer;
	}

	.clone-cancel:hover {
		background: color-mix(in srgb, var(--ink) 8%, transparent);
	}

	.spinner {
		width: 14px;
		height: 14px;
		border: 1.5px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: var(--radius-full);
		animation: spin 900ms linear infinite;
	}

	.spinner-small {
		display: inline-block;
		width: 12px;
		height: 12px;
		border: 1.5px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: var(--radius-full);
		animation: spin 900ms linear infinite;
	}


	.rows {
		flex: 0 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		padding: var(--space-2);
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.section-label {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-2) var(--space-2) 4px var(--space-2);
		font-size: var(--text-xs);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}

	.section-label .with-icon {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.section-hint {
		font-size: var(--text-caption);
		text-transform: none;
		font-weight: 400;
		color: var(--ink-faint);
	}

	.section-divider {
		height: 1px;
		background: var(--line);
		margin: var(--space-2) 0;
	}

	.row {
		background: transparent;
		border: none;
		color: var(--ink);
		text-align: left;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 7px var(--space-2);
		border-radius: var(--radius-md);
		font-family: var(--font-ui);
		font-size: var(--text-label);
		cursor: pointer;
		box-shadow: inset 0 0 0 1px transparent;
		transition: background var(--dur-fast) var(--ease-out),
			box-shadow var(--dur-fast) var(--ease-out);
	}

	/* La voce sotto le frecce e' la scelta, non un hover qualsiasi: fondo
	   accento al 7% e anello al 28%, la grammatica di selezione del sistema. */
	.row.sel {
		background: color-mix(in srgb, var(--brand) 7%, transparent);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--brand) 28%, transparent);
	}

	.row.sel .row-icon {
		color: var(--ink);
	}

	.row.sel .path {
		color: var(--ink-muted);
	}

	.row.sel .machine-tag:not(.open) {
		color: var(--ink-muted);
	}

	.row:disabled {
		opacity: 0.55;
		cursor: default;
	}

	.row-icon {
		display: flex;
		align-items: center;
		color: var(--ink-muted);
		flex-shrink: 0;
	}

	.row-icon.gh-icon {
		color: var(--brand-ink);
	}

	.name {
		font-weight: 600;
		min-width: 0;
		flex: 0 0 auto;
	}

	.name.font-mono {
		font-family: var(--font-mono);
	}

	/* Elenco unico (R-MI-21): sigla, nome e, a destra, le macchine dove esiste. */
	.machine-filters {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		padding: 4px var(--space-2) var(--space-2);
	}
	.machine-filter {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 5px 9px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--ink-muted);
		font: 500 var(--text-caption)/1 var(--font-ui);
		cursor: pointer;
		transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
	}
	.machine-filter:hover { background: var(--bg-hover); }
	.machine-filter[aria-pressed='true'] { color: var(--ink); background: var(--bg-active); border-color: var(--line-strong); }
	.machine-filter.offline { border-style: dashed; }
	.entry-row { min-height: 36px; }
	/* Il nome cede spazio alle macchine invece di spingerle fuori. */
	.entry-row .name {
		flex: 1 1 auto;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.entry-code {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 32px;
		height: 24px;
		padding: 0 5px;
		border-radius: var(--radius-sm);
		background: var(--bg-hover);
		font: 600 var(--text-caption)/1 var(--font-ui);
		color: var(--ink);
		flex-shrink: 0;
	}
	.entry-diverged { font-size: var(--text-caption); color: var(--warn); white-space: nowrap; }
	.entry-machines {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 4px;
		min-width: 0;
		margin-left: auto;
	}
	.machine-tag {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 3px 7px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-faint);
		font: 450 var(--text-caption)/1.2 var(--font-ui);
		white-space: nowrap;
	}
	.machine-tag.open { color: var(--ink); border-color: var(--line-strong); }
	.machine-tag.offline { border-style: dashed; }
	.machine-tag.closed { cursor: pointer; transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out); }
	.machine-tag.closed:hover { background: var(--bg-hover); color: var(--ink); }
	.machine-tag.pending { color: var(--ink-muted); border-style: dashed; }

	/* TM-6: la sezione Altrove dice per macchina se sta leggendo o non risponde. */
	.machine-load-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 4px var(--space-3);
		color: var(--ink-muted);
		font-size: var(--text-xs);
	}
	.machine-load-row.error { color: var(--warn); }

	/* TM-8: esito fallito dell'apertura, sulla riga che l'ha chiesta. */
	.open-error {
		padding: 2px var(--space-3) 4px;
		color: var(--danger);
		font-size: var(--text-xs);
	}

	.highlight-char {
		background: transparent;
		color: var(--ink);
		font-weight: 700;
		text-decoration: underline;
		text-decoration-color: var(--warn);
		text-decoration-thickness: 2px;
		text-underline-offset: 2px;
	}

	.badge {
		flex: 0 0 auto;
		font-size: var(--text-meta);
		border-radius: var(--radius-full);
		padding: 1px 6px;
	}
	.badge.private-badge {
		background: color-mix(in srgb, var(--ink) 8%, transparent);
		color: var(--ink-muted);
		border: 1px solid var(--line);
	}

	.path {
		flex: 1 1 auto;
		text-align: right;
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.repo-desc {
		flex: 1 1 auto;
		min-width: 0;
		font-size: var(--text-xs);
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.remote-row .name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.empty-row,
	.loading-row {
		padding: var(--space-2);
		font-size: var(--text-xs);
		color: var(--ink-faint);
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.gh-connect-prompt {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-2) var(--space-3);
		margin: var(--space-1) var(--space-2);
		background: var(--bg-hover);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		font-size: var(--text-xs);
		color: var(--ink-muted);
	}

	.btn-connect-gh {
		padding: 4px 10px;
		background: var(--brand);
		color: var(--on-brand);
		border: none;
		border-radius: var(--radius-md);
		font-size: var(--text-caption);
		font-weight: 600;
		cursor: pointer;
		transition: background var(--dur-fast) var(--ease-out);
	}

	.error {
		padding: var(--space-2) var(--space-4);
		font-size: var(--text-sm);
		color: var(--danger);
	}

	.new-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-4);
	}

	.new-title {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-weight: 600;
		font-size: var(--text-md);
		margin-bottom: var(--space-2);
	}

	.back-btn {
		display: inline-flex;
		background: transparent;
		border: none;
		color: var(--ink-muted);
		cursor: pointer;
		padding: 2px;
		border-radius: var(--radius-sm);
	}

	.back-btn:hover:not(:disabled) {
		color: var(--ink);
	}

	.browse-view {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.browse-head {
		display: flex;
		align-items: center;
		padding: var(--space-2) var(--space-3) 0;
	}

	.browse-back {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 8px;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-muted);
		font: 500 var(--text-sm)/1 var(--font-ui);
		cursor: pointer;
	}

	.browse-back:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.field-label {
		font-size: var(--text-xs);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--ink-muted);
		margin-top: var(--space-2);
	}

	.name-input {
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-input, transparent);
	}

	.name-input:focus {
		border-color: var(--brand);
	}

	.field-hint {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		overflow-wrap: anywhere;
	}

	.seg {
		display: flex;
		gap: 4px;
	}

	.seg button {
		flex: 1;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: var(--space-2) var(--space-3);
		background: transparent;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.seg button.on {
		color: var(--ink);
		border-color: var(--brand);
		background: color-mix(in srgb, var(--brand) 15%, transparent);
	}

	.seg button:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.link-btn {
		background: none;
		border: none;
		padding: 0;
		color: var(--brand);
		cursor: pointer;
		font: inherit;
		text-decoration: underline;
	}

	.new-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
		margin-top: var(--space-3);
	}

	.new-actions button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: var(--space-2) var(--space-4);
		border-radius: var(--radius-md);
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.btn-secondary {
		background: transparent;
		border: 1px solid var(--line-strong);
		color: var(--ink);
	}

	.btn-primary {
		background: var(--brand);
		border: 1px solid var(--brand);
		color: var(--on-brand, #fff);
	}

	.new-actions button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
</style>
