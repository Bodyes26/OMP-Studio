/**
 * Funzioni pure della pagina Provider: elenco a sinistra, scelte di
 * «Aggiungi», versioni superate, quote, server propri e collegamento con i
 * modelli gratuiti. Nessuno stato: cosi' si provano senza la GUI.
 */
import { providersMatch } from '#lib/quota/providers.ts';
import { dedupeSharedLimits, limitTone, remainingFractionOf, type QuotaTone } from '#lib/quota/resolve.ts';
import type { QuotaReport } from '#lib/stores/quota.svelte.ts';
import type { AuthAccount, ProviderAuthentication, ProviderSummary } from '#lib/stores/modelSettingsHelpers.ts';
import type { CustomProviderDef, CustomModelDef } from '#lib/stores/modelSettings.svelte.ts';
import type { FreeModelsView, ProviderView } from '#lib/freeModels/types.ts';

/** Come `OAUTH_PROVIDER_ALIASES` dello store, passato dal chiamante. */
export type Aliases = Readonly<Record<string, string>>;

export function canonicalId(id: string, aliases: Aliases): string {
	return aliases[id] ?? id;
}

// --- Gratuiti ---------------------------------------------------------------

/** Voce del catalogo dei gratuiti che corrisponde al provider `id` di omp. */
export function freeEntryFor(view: FreeModelsView | null, id: string): ProviderView | null {
	return (
		view?.providers.find(
			(entry) =>
				entry.status !== 'excluded' &&
				entry.status !== 'dead' &&
				(entry.connectedOmpId === id || entry.omp.builtinId === id || entry.omp.custom?.id === id)
		) ?? null
	);
}

/** Si collega solo con i gratuiti: nessun accesso integrato in omp. */
export function isFreeOnly(entry: ProviderView): boolean {
	return !entry.omp.builtinId && !!entry.omp.custom;
}

export function requiresFreeAccount(entry: ProviderView): boolean {
	return entry.discovery.kind === 'ompAllowlist' && entry.discovery.requiresFreeAccount;
}

/** Id di omp sotto cui arrivano i modelli gratuiti del provider. */
export function ompIdsFor(entry: ProviderView): string[] {
	return [...new Set([entry.connectedOmpId, entry.omp.builtinId, entry.omp.custom?.id])].filter(
		(id): id is string => !!id
	);
}

/** Il provider contribuisce ai gratuiti: collegato, confermato e non escluso. */
export function usedForFree(view: FreeModelsView | null, entry: ProviderView): boolean {
	if (!view || entry.connection === 'notConnected') return false;
	if (requiresFreeAccount(entry) && !view.settings.confirmedFreeAccounts.includes(entry.id)) return false;
	return !ompIdsFor(entry).some((id) => view.settings.excludedProviders.includes(id));
}

/** Nuove impostazioni dei gratuiti per includere o togliere un provider. */
export function freeUsagePatch(
	view: FreeModelsView,
	entry: ProviderView,
	wanted: boolean
): { excludedProviders: string[]; confirmedFreeAccounts: string[] } {
	const ids = new Set(ompIdsFor(entry));
	const excludedProviders = view.settings.excludedProviders.filter((id) => !ids.has(id));
	if (!wanted) excludedProviders.push(...ids);
	const confirmed = view.settings.confirmedFreeAccounts.filter((id) => id !== entry.id);
	if (wanted && requiresFreeAccount(entry)) confirmed.push(entry.id);
	return { excludedProviders, confirmedFreeAccounts: confirmed };
}

// --- Elenco -------------------------------------------------------------------

export interface ProviderRow {
	id: string;
	name: string;
	summary: ProviderSummary | null;
	/** Non passa da omp login: si gestisce tutto dai gratuiti. */
	freeOnly: ProviderView | null;
	enabled: boolean;
}

/**
 * Elenco a sinistra: i provider collegati, quelli spenti, i server propri e
 * quelli solo gratuiti; gli altri si trovano in «Aggiungi provider». Il
 * provider selezionato compare comunque (`/login <provider>`). Spenti in coda.
 */
export function providerRows(
	summaries: readonly ProviderSummary[],
	custom: Readonly<Record<string, CustomProviderDef>>,
	view: FreeModelsView | null,
	disabled: ReadonlySet<string>,
	selectedId: string | null
): ProviderRow[] {
	const rows = new Map<string, ProviderRow>();
	const add = (id: string, name: string, summary: ProviderSummary | null) => {
		const entry = freeEntryFor(view, id);
		rows.set(id, {
			id,
			name: entry && isFreeOnly(entry) ? entry.label : name,
			summary,
			freeOnly: entry && isFreeOnly(entry) ? entry : null,
			enabled: !disabled.has(id)
		});
	};
	for (const p of summaries) {
		if (p.configured || disabled.has(p.id) || p.isCustom || p.id === selectedId) add(p.id, p.name, p);
	}
	for (const id of Object.keys(custom)) if (!rows.has(id)) add(id, id, null);
	for (const entry of view?.providers ?? []) {
		if (!isFreeOnly(entry) || entry.connection === 'notConnected') continue;
		const id = entry.connectedOmpId ?? entry.omp.custom?.id ?? entry.id;
		if (!rows.has(id)) add(id, entry.label, null);
	}
	if (selectedId && !rows.has(selectedId)) add(selectedId, selectedId, null);
	return [...rows.values()].sort(
		(a, b) => Number(!a.enabled) - Number(!b.enabled) || a.name.localeCompare(b.name)
	);
}

// --- Aggiungi provider ------------------------------------------------------

export type AddKind = 'account' | 'key' | 'anonymous' | null;

export interface AddOption {
	id: string;
	name: string;
	kind: AddKind;
	/** Voce dei gratuiti collegata a questa scelta, se c'e'. */
	free: ProviderView | null;
}

/**
 * Scelte di «Aggiungi»: quelle di `omp login`, i provider del catalogo non
 * configurati e quelli solo gratuiti. `featured` mette in testa i piu' comuni e
 * dice se chiedono account o chiave.
 */
export function addOptions(input: {
	login: readonly { id: string; name: string }[];
	summaries: readonly ProviderSummary[];
	view: FreeModelsView | null;
	taken: ReadonlySet<string>;
	featured: readonly { ids: readonly string[]; auth: 'code' | 'browser' | 'key' | 'local' }[];
	query: string;
	onlyFree: boolean;
}): AddOption[] {
	const out = new Map<string, AddOption>();
	const rank = new Map<string, number>();
	const kindOf = new Map<string, AddKind>();
	input.featured.forEach((def, index) => {
		for (const id of def.ids) {
			rank.set(id, index);
			kindOf.set(id, def.auth === 'key' ? 'key' : def.auth === 'local' ? null : 'account');
		}
	});
	const add = (id: string, name: string) => {
		if (out.has(id) || input.taken.has(id)) return;
		const free = freeEntryFor(input.view, id);
		out.set(id, { id, name, kind: kindOf.get(id) ?? null, free });
	};
	for (const p of input.login) add(p.id, p.name);
	for (const p of input.summaries) if (!p.configured && !p.isCustom) add(p.id, p.name);
	for (const entry of input.view?.providers ?? []) {
		if (!isFreeOnly(entry) || entry.status === 'excluded' || entry.status === 'dead') continue;
		if (entry.connection !== 'notConnected') continue;
		const id = entry.omp.custom!.id;
		if (out.has(id) || input.taken.has(id)) continue;
		out.set(id, {
			id,
			name: entry.label,
			kind: entry.omp.custom!.auth === 'none' ? 'anonymous' : 'key',
			free: entry
		});
	}
	const needle = input.query.trim().toLowerCase();
	return [...out.values()]
		.filter(
			(o) =>
				(!input.onlyFree || o.free) &&
				(!needle || o.name.toLowerCase().includes(needle) || o.id.toLowerCase().includes(needle))
		)
		.sort(
			(a, b) =>
				(rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || a.name.localeCompare(b.name)
		);
}

// --- Modelli: versioni superate --------------------------------------------

/** `claude-opus-4-5-20251101` → famiglia `claude-opus-#`, versione [4,5]. */
function modelFamily(id: string): { family: string; version: number[]; dated: boolean } {
	const undated = id.replace(/[-@_](20\d{6}|20\d\d-\d\d-\d\d)(?=$|[-@_:])/, '');
	const version: number[] = [];
	const family = undated
		.replace(/\d+(?:\.\d+)*/g, (match) => {
			version.push(...match.split('.').map(Number));
			return '#';
		})
		.replace(/#(?:-#)+/g, '#');
	return { family, version, dated: undated !== id };
}

function compareVersions(a: number[], b: number[]): number {
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		const diff = (a[i] ?? 0) - (b[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

/** Selettori superati da una versione piu' nuova (o dalla stessa senza data). */
export function supersededSelectors(models: readonly { id: string; selector: string }[]): string[] {
	const parsed = models.map((m) => ({ selector: m.selector, ...modelFamily(m.id) }));
	return parsed
		.filter((m) =>
			parsed.some((other) => {
				if (other.family !== m.family || other.selector === m.selector) return false;
				const diff = compareVersions(other.version, m.version);
				return diff > 0 || (diff === 0 && m.dated && !other.dated);
			})
		)
		.map((m) => m.selector);
}

// --- Ruoli che usano il provider -------------------------------------------

export interface RoleUse {
	label: string;
	primary: string;
	fallbacks: readonly string[];
}

function selectorProvider(selector: string): string {
	const [first = '', second = ''] = selector.split('/');
	// I motori di ricerca si assegnano come `web/tavily`: il provider e' il secondo.
	return first === 'web' ? second.split(':')[0] : first;
}

export function usedBy(
	providerId: string,
	roles: readonly RoleUse[],
	aliases: Aliases
): { primary: string[]; fallback: string[] } {
	const mine = (selector: string) =>
		!!selector && canonicalId(selectorProvider(selector), aliases) === canonicalId(providerId, aliases);
	const primary = roles.filter((r) => mine(r.primary)).map((r) => r.label);
	const fallback = roles
		.filter((r) => !mine(r.primary) && r.fallbacks.some(mine))
		.map((r) => r.label);
	return { primary, fallback };
}

// --- Quote ------------------------------------------------------------------

export interface QuotaRow {
	key: string;
	label: string;
	/** Email o id, solo se il provider ha piu' di un account. */
	account: string | null;
	percent: number;
	tone: QuotaTone;
	resetsAt: number | undefined;
}

export function quotaRows(reports: readonly QuotaReport[], providerId: string): QuotaRow[] {
	const mine = reports.filter((r) => providersMatch(r.provider, providerId));
	return mine.flatMap((report, index) =>
		dedupeSharedLimits(report.limits ?? []).map((limit, position) => {
			const percent = Math.round(remainingFractionOf(limit) * 100);
			return {
				key: `${index}:${position}:${limit.id}`,
				label: limit.window?.label ?? limit.label,
				account:
					mine.length > 1
						? (report.metadata?.email ?? report.metadata?.accountId ?? null)
						: null,
				percent,
				tone: limitTone(percent, limit.status),
				resetsAt: limit.window?.resetsAt ?? limit.resetsAt
			};
		})
	);
}

export function lowestPercent(rows: readonly QuotaRow[]): number | null {
	return rows.length === 0 ? null : Math.min(...rows.map((r) => r.percent));
}

// --- Controllo dell'accesso ------------------------------------------------

export type AccountCheck = 'works' | 'providerWorks' | 'reauth' | 'unavailable' | 'unverified';

/**
 * Esito di «Controlla accesso» per un account. La sonda di Studio e' per
 * provider: con piu' account si dichiara «funziona» solo se c'e' una quota
 * letta proprio per quell'account, altrimenti si dice che vale per il provider.
 */
export function accountCheck(
	account: AuthAccount,
	accountCount: number,
	reports: readonly QuotaReport[],
	status: ProviderAuthentication['status']
): AccountCheck {
	const own = reports.some(
		(r) =>
			providersMatch(r.provider, account.provider) &&
			!!(r.limits?.length) &&
			((!!account.email && r.metadata?.email === account.email) ||
				(!!account.accountId && r.metadata?.accountId === account.accountId))
	);
	if (status === 'reauth_required') return 'reauth';
	if (status === 'unavailable') return own ? 'works' : 'unavailable';
	if (status !== 'verified') return own ? 'works' : 'unverified';
	return own || accountCount === 1 ? 'works' : 'providerWorks';
}

// --- Server proprio ---------------------------------------------------------

export const SERVER_PRESETS = [
	{ id: 'ollama', name: 'Ollama', url: 'http://localhost:11434/v1' },
	{ id: 'lm-studio', name: 'LM Studio', url: 'http://localhost:1234/v1' }
] as const;

export type ServerApi = 'openai-completions' | 'openai-responses' | 'anthropic-messages';

export function slugifyProviderName(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9-_]/g, '-')
		.replace(/^-+|-+$/g, '')
		.replace(/--+/g, '-');
}

export function isHttpUrl(value: string): boolean {
	return /^https?:\/\/[^\s/]+/i.test(value.trim());
}

export function looksLikeEmbedding(modelId: string): boolean {
	return /embed|rerank|whisper|tts/i.test(modelId);
}

/**
 * Definizione da scrivere in `models.yml`. Una chiave vuota diventa
 * `auth: none`; se la chiave e' redatta (arriva da un'altra macchina) non si
 * tocca ne' lei ne' l'autenticazione.
 */
export function serverDefinition(
	form: { baseUrl: string; api: ServerApi; apiKey: string; models: CustomModelDef[] },
	existing: CustomProviderDef | undefined
): CustomProviderDef {
	const redacted = !!existing?.hasApiKey && existing.apiKey === undefined;
	const key = form.apiKey.trim();
	const auth = existing?.auth === 'oauth' ? 'oauth' : redacted && !key ? existing?.auth : key ? 'apiKey' : 'none';
	return {
		...existing,
		baseUrl: form.baseUrl.trim(),
		api: form.api,
		apiKey: redacted && !key ? undefined : key || undefined,
		auth,
		models: form.models.map((m) => ({ ...m, id: m.id.trim(), name: m.name.trim() || m.id.trim() }))
	};
}
