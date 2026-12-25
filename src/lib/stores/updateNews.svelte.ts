import { invoke } from '#lib/backend/ipc.ts';
import { compareOmpVersions } from '#lib/backend/peerUpdateRules.ts';
import { i18n } from '#lib/i18n/i18n.svelte.ts';
import {
	latestEntries,
	newsMarker,
	newsSince,
	parseChangelog,
	type ChangelogEntry,
	type ChangelogRelease,
	type NewsMarker
} from '#lib/updates/changelog.ts';
import { ompChangelogStore } from './ompChangelog.svelte.ts';
import { loadSharedSettings } from './sharedSettings';

const MARKER_KEY = 'studioNewsRead';

/** Impronte di entrambe le lingue: cambiare lingua non rende «nuovo» cio' che e' letto. */
interface StoredMarker {
	it: NewsMarker;
	en: NewsMarker;
}

async function installedReleases(): Promise<Record<'it' | 'en', ChangelogRelease[]>> {
	const [it, en] = await Promise.all([
		import('../../../CHANGELOG.md?raw'),
		import('../../../CHANGELOG.en.md?raw')
	]);
	return { it: parseChangelog(it.default), en: parseChangelog(en.default) };
}

function isMarker(value: unknown): value is NewsMarker {
	return typeof value === 'object' && value !== null && 'keys' in value && Array.isArray(value.keys);
}

/**
 * Novita' di Studio e di omp (AGG-002…005): quelle della versione che si puo'
 * installare e quelle della versione appena installata, non ancora lette.
 */
class UpdateNewsStore {
	/** Voci della versione disponibile, assenti senza rete. */
	studioNext = $state.raw<ChangelogEntry[]>([]);
	ompNext = $state.raw<ChangelogEntry[]>([]);
	/** Voci arrivate con l'ultimo aggiornamento e non ancora lette. */
	get studioUnread(): ChangelogEntry[] {
		if (!this.#loaded || !this.#read) return [];
		return newsSince(this.#loaded[i18n.locale], this.#read[i18n.locale]);
	}
	/** Voci della versione installata, per chi riapre Novita' senza nulla di nuovo. */
	get studioCurrent(): ChangelogEntry[] {
		return this.#loaded ? latestEntries(this.#loaded[i18n.locale]) : [];
	}
	/** Entrambe le lingue: gli elenchi seguono quella scelta senza rileggere. */
	#loaded = $state.raw<Record<'it' | 'en', ChangelogRelease[]> | null>(null);
	#read = $state.raw<StoredMarker | null>(null);
	#installed: Promise<Record<'it' | 'en', ChangelogRelease[]>> | null = null;
	#studioRef: string | null = null;
	#ompVersion: string | null = null;

	#releases() {
		this.#installed ??= installedReleases();
		return this.#installed;
	}

	/** Confronta la versione installata con l'ultima letta; il primo avvio conta come letto. */
	async loadUnread(): Promise<void> {
		this.#loaded = await this.#releases();
		const store = await loadSharedSettings();
		const stored = await store.get<Partial<StoredMarker>>(MARKER_KEY);
		if (!isMarker(stored?.it) || !isMarker(stored?.en)) {
			await this.markRead();
			return;
		}
		this.#read = { it: stored.it, en: stored.en };
	}

	/** Da qui in poi le voci installate sono lette. L'elenco aperto lo conserva la finestra. */
	async markRead(): Promise<void> {
		const releases = await this.#releases();
		const marker: StoredMarker = { it: newsMarker(releases.it), en: newsMarker(releases.en) };
		this.#read = marker;
		const store = await loadSharedSettings();
		await store.set(MARKER_KEY, marker);
		await store.save();
	}

	async loadStudioNext(reference: string | null): Promise<void> {
		const locale = i18n.locale;
		const key = reference && `${locale}:${reference}`;
		if (key === this.#studioRef) return;
		this.#studioRef = key;
		this.studioNext = [];
		if (!reference) return;
		try {
			const [text, installed] = await Promise.all([
				invoke<string>('fetch_update_changelog', { product: 'studio', reference, english: locale === 'en' }),
				this.#releases()
			]);
			if (this.#studioRef !== key) return;
			this.studioNext = newsSince(parseChangelog(text), newsMarker(installed[locale]));
		} catch {
			// Senza rete la finestra resta utilizzabile, senza elenco; si riprova alla prossima apertura.
			if (this.#studioRef === key) this.#studioRef = null;
		}
	}

	async loadOmpNext(version: string | null, current: string | null): Promise<void> {
		if (version === this.#ompVersion) return;
		this.#ompVersion = version;
		this.ompNext = [];
		if (!version || !current) return;
		try {
			const text = await invoke<string>('fetch_update_changelog', { product: 'omp', reference: `v${version}`, english: true });
			if (this.#ompVersion !== version) return;
			this.ompNext = parseChangelog(text)
				.filter((release) => release.version !== null && compareOmpVersions(release.version, current) > 0)
				.flatMap((release) => release.entries);
		} catch {
			if (this.#ompVersion === version) this.#ompVersion = null;
		}
	}

	/** Voci di omp installate: le nuove dall'ultima lettura, o tutta la storia. */
	ompInstalled(full = false): ChangelogEntry[] {
		const { unseenMarkdown, fullMarkdown } = ompChangelogStore;
		if (full) return parseChangelog(fullMarkdown).flatMap((release) => release.entries);
		return unseenMarkdown
			? parseChangelog(unseenMarkdown).flatMap((release) => release.entries)
			: latestEntries(parseChangelog(fullMarkdown));
	}
}

export const updateNews = new UpdateNewsStore();
