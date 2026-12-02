/**
 * Stato dello sfogliatore di Studio (C-P3, COM-011…017).
 *
 * Una istanza per superficie: la palette degli allegati, il selettore dei
 * progetti e le impostazioni possono tenerne aperte piu' d'una insieme, quindi
 * niente singleton. Il componente `PathBrowser.svelte` rende questo stato; la
 * navigazione e la selezione restano qui per essere provate da sole.
 */
import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { linkErrorText } from '#lib/remote/linkErrors.ts';
import {
	browseBreadcrumbs,
	browseCompletions,
	browseParentPath,
	normalizeBrowsePath,
	type BrowseEntry,
	type BrowseListing,
	type BrowseShortcut,
	type PathBrowserMode
} from './pathBrowser.ts';

export type {
	BrowseEntry,
	BrowseListing,
	BrowsePlaceKind,
	BrowseShortcut,
	PathBrowserMode
} from './pathBrowser.ts';
export { browseBreadcrumbs, browseCompletions, browseParentPath, normalizeBrowsePath } from './pathBrowser.ts';

/** Come chiedere un elenco. Iniettabile per provare lo store senza IPC. */
export type BrowseInvoker = (
	path: string,
	mode: PathBrowserMode,
	machine: MachineId
) => Promise<BrowseListing>;

export interface PathBrowserOptions {
	mode?: PathBrowserMode;
	/** Selezione multipla: in modalita' file tiene piu' percorsi alla volta. */
	multiple?: boolean;
	machine?: MachineId;
	browse?: BrowseInvoker;
	/** Nome da mettere nella frase d'errore del collegamento (mai l'id). */
	machineName?: (machine: MachineId) => string;
	/** Filtro dell'ospite sui file: per esempio i tipi accettati da una pagina
	 * (COM-017). Le cartelle restano sempre visibili, altrimenti lo sfogliatore
	 * non potrebbe piu' navigare. */
	filter?: (entry: BrowseEntry) => boolean;
}

export interface PathBrowserSelection {
	machine: MachineId;
	paths: string[];
}

function defaultBrowse(path: string, mode: PathBrowserMode, machine: MachineId): Promise<BrowseListing> {
	return invoke<BrowseListing>(
		'fs_browse',
		{ path, mode },
		machine === LOCAL_MACHINE ? undefined : { machine }
	);
}

export class PathBrowser {
	readonly mode: PathBrowserMode;
	readonly multiple: boolean;

	/** Ultima cartella letta con successo. */
	path = $state('');
	/** Testo del campo percorso: si edita senza perdere l'elenco a schermo. */
	pathInput = $state('');
	machine = $state<MachineId>(LOCAL_MACHINE);
	entries = $state<BrowseEntry[]>([]);
	shortcuts = $state<BrowseShortcut[]>([]);
	parent = $state<string | null>(null);
	home = $state('');
	filesAllowed = $state(true);
	/** Percorsi scelti in modalita' file; restano anche cambiando cartella. */
	selected = $state<string[]>([]);
	cursor = $state(0);
	showHidden = $state(false);
	loading = $state(false);
	error = $state<string | null>(null);

	private failedPath: string | null = null;
	/** Ogni navigazione invalida le risposte delle precedenti. */
	private request = 0;
	private readonly browse: BrowseInvoker;
	private readonly filter: ((entry: BrowseEntry) => boolean) | null;
	private readonly machineName: (machine: MachineId) => string;

	constructor(options: PathBrowserOptions = {}) {
		this.mode = options.mode ?? 'folders';
		this.multiple = options.multiple ?? false;
		this.machine = options.machine ?? LOCAL_MACHINE;
		this.browse = options.browse ?? defaultBrowse;
		this.filter = options.filter ?? null;
		// Senza un nome l'errore dice «l'altra macchina»: la finestra passa il
		// nome vero, il test puo' restare sull'id.
		this.machineName = options.machineName ?? (() => '');
	}

	/** Righe visibili: il backend marca le nascoste, la finestra decide. Il
	 * filtro dell'ospite vale solo per i file, cosi' le cartelle restano
	 * sempre raggiungibili. */
	get visibleEntries(): BrowseEntry[] {
		return this.entries.filter(
			(entry) =>
				(this.showHidden || !entry.hidden) &&
				(entry.isDir || this.filter === null || this.filter(entry))
		);
	}

	get breadcrumbs() {
		return browseBreadcrumbs(this.path);
	}

	get completions(): string[] {
		return browseCompletions(this.pathInput, this.path, this.entries);
	}

	get selectedCount(): number {
		return this.selected.length;
	}

	get canConfirm(): boolean {
		if (this.loading) return false;
		return this.mode === 'files' ? this.selected.length > 0 : this.path.length > 0;
	}

	isSelected(entry: BrowseEntry): boolean {
		return this.selected.includes(entry.path);
	}

	selectable(entry: BrowseEntry): boolean {
		return this.mode === 'files' && !entry.isDir;
	}

	/** Prima apertura su una macchina: la selezione di un'altra non vale. */
	async open(machine: MachineId = this.machine, path = ''): Promise<boolean> {
		this.machine = machine;
		this.path = '';
		this.pathInput = '';
		this.entries = [];
		this.shortcuts = [];
		this.parent = null;
		this.home = '';
		this.filesAllowed = true;
		this.selected = [];
		this.cursor = 0;
		this.showHidden = false;
		this.error = null;
		this.failedPath = null;
		return this.load(path);
	}

	async load(path: string): Promise<boolean> {
		const target = path.trim() === '' ? '' : normalizeBrowsePath(path);
		const token = ++this.request;
		this.loading = true;
		this.error = null;
		try {
			const listing = await this.browse(target, this.mode, this.machine);
			if (token !== this.request) return false;
			this.apply(listing);
			this.failedPath = null;
			return true;
		} catch (error) {
			if (token !== this.request) return false;
			this.failedPath = target;
			// R-MI-79: un codice del collegamento diventa una frase con il
			// nome della macchina; un errore senza codice resta com'e'.
			this.error = linkErrorText(error, this.machineName(this.machine));
			return false;
		} finally {
			if (token === this.request) this.loading = false;
		}
	}

	private apply(listing: BrowseListing): void {
		this.path = listing.path;
		this.pathInput = listing.path;
		this.parent = listing.parent ?? browseParentPath(listing.path);
		this.home = listing.home;
		this.entries = listing.entries;
		this.shortcuts = listing.shortcuts;
		this.filesAllowed = listing.filesAllowed;
		this.cursor = 0;
	}

	async go(path: string): Promise<boolean> {
		return this.load(path);
	}

	async goParent(): Promise<boolean> {
		return this.parent ? this.load(this.parent) : false;
	}

	async goShortcut(shortcut: BrowseShortcut): Promise<boolean> {
		return this.load(shortcut.path);
	}

	/** Invio nel campo percorso. */
	async submitPath(): Promise<boolean> {
		const text = this.pathInput.trim();
		if (!text) return false;
		if (normalizeBrowsePath(text) === normalizeBrowsePath(this.path)) {
			this.pathInput = this.path;
			return true;
		}
		return this.load(text);
	}

	/** Riunisce il campo percorso all'ultima cartella letta (Esc nel campo). */
	resetPathInput(): void {
		this.pathInput = this.path;
	}

	async retry(): Promise<boolean> {
		return this.failedPath === null ? false : this.load(this.failedPath);
	}

	async activate(entry?: BrowseEntry): Promise<void> {
		const target = entry ?? this.visibleEntries[this.cursor];
		if (!target) return;
		if (target.isDir) {
			await this.load(target.path);
			return;
		}
		this.toggle(target);
	}

	/** Click su una riga: le cartelle entrano, i file si scelgono. */
	async choose(entry: BrowseEntry): Promise<void> {
		const index = this.visibleEntries.indexOf(entry);
		if (index >= 0) this.cursor = index;
		await this.activate(entry);
	}

	toggle(entry: BrowseEntry): boolean {
		if (!this.selectable(entry)) return false;
		if (this.selected.includes(entry.path)) {
			this.selected = this.selected.filter((path) => path !== entry.path);
			return true;
		}
		this.selected = this.multiple ? [...this.selected, entry.path] : [entry.path];
		return true;
	}

	clearSelection(): void {
		this.selected = [];
	}

	moveCursor(delta: number): void {
		const length = this.visibleEntries.length;
		if (length === 0) {
			this.cursor = 0;
			return;
		}
		this.cursor = Math.min(Math.max(this.cursor + delta, 0), length - 1);
	}

	moveCursorTo(index: number): void {
		const length = this.visibleEntries.length;
		this.cursor = length === 0 ? 0 : Math.min(Math.max(index, 0), length - 1);
	}

	/** Esito per l'ospite: `null` finche' l'azione primaria non e' lecita. */
	confirm(): PathBrowserSelection | null {
		if (!this.canConfirm) return null;
		const paths = this.mode === 'files' ? [...this.selected] : [this.path];
		return { machine: this.machine, paths };
	}
}
