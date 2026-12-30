// Estensione OMP: quota dei subagenti (SUB-010, SUB-011, SUB-012).
//
// Prima che un subagente parta, controlla se il modello scelto ha la quota
// esaurita. In quel caso passa alla prima riserva che ne ha ancora; se il
// modello lo aveva chiesto l'utente, ferma il lancio e fa domandare a lui.
// Vale solo per i subagenti e solo a quota esaurita: un dato che manca o che
// non si riesce a leggere lascia tutto com'e'.
//
// I dati arrivano da omp (`authStorage.usage`), che li tiene gia' in cache per
// ogni fornitore: nessuna lettura in piu' e nessuna copia da tenere allineata.

interface UsageLimit {
	id?: string;
	status?: string;
	scope?: { shared?: boolean; tier?: string; modelId?: string };
	window?: { resetsAt?: number };
	amount?: { remainingFraction?: number };
}
export interface UsageReport {
	provider: string;
	fetchedAt?: number;
	limits: UsageLimit[];
}
export interface ModelRef {
	provider: string;
	id: string;
	name?: string;
}
interface TaskCall {
	tasks?: { agent?: string; model?: unknown }[];
	agent?: string;
	model?: unknown;
}
interface SpawnEvent {
	agent: string;
	modelRole?: string;
	patterns?: string[];
	parentToolCallId?: string;
	itemIndex?: number;
}
interface SpawnDecision {
	model?: string[];
	note?: string;
	block?: boolean;
	reason?: string;
}
interface QuotaContext {
	models: { resolve(pattern: string): ModelRef | undefined | Promise<ModelRef | undefined> };
	modelRegistry: { authStorage: { usage: { reports(): Promise<UsageReport[] | null | undefined> } } };
}
interface OmpSettings {
	getModelRole(role: string): string | undefined;
	getGlobalSettings(): { retry?: { fallbackChains?: Record<string, string[]> } };
	getProjectSettings(): { retry?: { fallbackChains?: Record<string, string[]> } };
}
interface ExtensionApi {
	pi?: { Settings?: { instance: OmpSettings } };
	on(event: string, handler: (event: never, ctx: QuotaContext) => unknown): void;
}

/** Oltre questo tempo il subagente parte comunque: la quota e' solo un aiuto. */
const READ_TIMEOUT_MS = 4000;
/** I subagenti lanciati insieme condividono una sola lettura. */
const READ_TTL_MS = 30_000;
/** Ruolo da cui si prendono le riserve quando l'agente non ne ha (SUB-011). */
const RESERVE_ROLE = "task";
/** Parole troppo comuni per dire che l'utente ha chiesto quel modello. */
const GENERIC_WORDS = new Set(["high", "medium", "low", "mini", "nano", "flash", "fast", "free", "preview", "latest", "chat", "code", "instruct", "thinking"]);

function text(it: string, en: string): string {
	return process.env.OMP_STUDIO_LOCALE === "it" ? it : en;
}

/**
 * Ora di azzeramento se il modello non ha piu' quota (`null` se ignota),
 * `undefined` se ne ha ancora o non si sa. Con piu' account basta che uno ne abbia.
 */
export function exhaustedUntil(model: ModelRef, reports: readonly UsageReport[], now: number): number | null | undefined {
	const accounts = reports.filter((report) => report.provider === model.provider);
	if (accounts.length === 0) return undefined;
	let earliest: number | null = null;
	for (const report of accounts) {
		// Una finestra gia' azzerata dopo la lettura non dice piu' nulla.
		const limits = report.limits.filter((limit) => {
			const resetsAt = limit.window?.resetsAt;
			return resetsAt === undefined || resetsAt > now;
		});
		const spent = limits.filter((limit) => limit.status === "exhausted" || (limit.amount?.remainingFraction ?? 1) <= 0);
		// Un limite senza ambito dichiarato puo' riguardare altri modelli: da
		// solo non basta, serve che siano esauriti tutti.
		const blocking = spent.length > 0 && spent.length === report.limits.length
			? spent
			: spent.filter(({ scope }) => scope?.tier || scope?.modelId
				? (scope.tier ? model.id.includes(scope.tier) : true) && (scope.modelId ? model.id === scope.modelId : true)
				: scope?.shared === true);
		if (blocking.length === 0) return undefined;
		const resets = blocking.map((limit) => limit.window?.resetsAt);
		// Riparte solo quando si sono azzerati tutti i limiti che lo fermano.
		const until = resets.every((at): at is number => at !== undefined) ? Math.max(...resets) : null;
		if (until !== null) earliest = earliest === null ? until : Math.min(earliest, until);
	}
	return earliest;
}

/** Vero se l'ultimo messaggio dell'utente nomina l'agente o il modello. */
export function namedByUser(prompt: string, agent: string, model: ModelRef): boolean {
	const said = prompt.toLowerCase();
	if (agent.includes("-") && said.includes(agent.toLowerCase())) return true;
	return model.id.toLowerCase().split(/[^a-z]+/)
		.some((word) => word.length >= 4 && !GENERIC_WORDS.has(word) && new RegExp(`\\b${word}\\b`).test(said));
}

function clock(at: number | null, now: number): string {
	if (at === null) return "";
	const date = new Date(at);
	const sameDay = date.toDateString() === new Date(now).toDateString();
	return date.toLocaleString(text("it-IT", "en-US"), sameDay ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" });
}

export async function decideSpawn(
	event: SpawnEvent,
	input: {
		reports: readonly UsageReport[];
		resolve(pattern: string): Promise<ModelRef | undefined>;
		/** Riserve dopo i modelli dell'agente, nell'ordine in cui provarle. */
		reserves: readonly string[];
		requested(model: ModelRef): boolean;
		now: number;
	}
): Promise<SpawnDecision | undefined> {
	const patterns = event.patterns ?? [];
	let chosen: ModelRef | undefined;
	let next = 0;
	while (!chosen && next < patterns.length) chosen = await input.resolve(patterns[next++]);
	if (!chosen) return undefined;
	const until = exhaustedUntil(chosen, input.reports, input.now);
	if (until === undefined) return undefined;

	const usable: { pattern: string; model: ModelRef }[] = [];
	for (const pattern of new Set([...patterns.slice(next), ...input.reserves])) {
		const model = await input.resolve(pattern);
		if (model && exhaustedUntil(model, input.reports, input.now) === undefined) usable.push({ pattern, model });
	}
	const reserve = usable[0]?.model;
	const when = clock(until, input.now);
	const spent = `${chosen.provider}/${chosen.id}`;

	if (input.requested(chosen)) {
		return {
			block: true,
			reason:
				`Studio did not start this subagent: ${spent} is out of quota${when ? ` until ${when}` : ""}, and the user asked for that model. ` +
				`Do not pick another model yourself. Ask the user, with the ask tool, whether to wait for the reset` +
				(reserve ? ` or use ${reserve.provider}/${reserve.id} instead.` : ".")
		};
	}
	// Senza riserve non c'e' niente di meglio da proporre: decide omp.
	if (!reserve) return undefined;
	return {
		model: usable.map((item) => item.pattern),
		note: when
			? text(`Quota esaurita per ${chosen.id} fino a: ${when}. Al suo posto lavora ${reserve.id}.`, `${chosen.id} is out of quota until ${when}. ${reserve.id} is working in its place.`)
			: text(`Quota esaurita per ${chosen.id}. Al suo posto lavora ${reserve.id}.`, `${chosen.id} is out of quota. ${reserve.id} is working in its place.`)
	};
}

function reservesFor(settings: OmpSettings | undefined, role: string | undefined): string[] {
	if (!settings) return [];
	const chains = { ...settings.getGlobalSettings().retry?.fallbackChains, ...settings.getProjectSettings().retry?.fallbackChains };
	const task = settings.getModelRole(RESERVE_ROLE)?.split(",").map((item) => item.trim()).filter(Boolean) ?? [];
	return [...(role ? chains[role] ?? [] : []), ...task, ...(chains[RESERVE_ROLE] ?? [])];
}

export default function studioQuota(pi: ExtensionApi): void {
	let prompt = "";
	let reading: { at: number; reports: Promise<UsageReport[]> } | undefined;
	/** Modelli indicati nella chiamata `task`: omp non li distingue nell'evento. */
	const calls = new Map<string, TaskCall>();

	function readReports(ctx: QuotaContext): Promise<UsageReport[]> {
		const now = Date.now();
		if (!reading || now - reading.at > READ_TTL_MS) {
			const reports = Promise.race([
				ctx.modelRegistry.authStorage.usage.reports(),
				new Promise<null>((done) => setTimeout(done, READ_TIMEOUT_MS, null))
			]).then((value) => value ?? []).catch(() => []);
			reading = { at: now, reports };
		}
		return reading.reports;
	}

	pi.on("before_agent_start", (event: { prompt?: string }) => {
		prompt = event.prompt ?? "";
	});
	pi.on("tool_call", (event: { toolName: string; toolCallId: string; input?: TaskCall }) => {
		if (event.toolName === "task" && event.input) calls.set(event.toolCallId, event.input);
	});
	pi.on("tool_result", (event: { toolCallId: string }) => {
		calls.delete(event.toolCallId);
	});
	pi.on("before_subagent_spawn", async (event: SpawnEvent, ctx) => {
		try {
			const call = calls.get(event.parentToolCallId ?? "");
			const item = call?.tasks?.[event.itemIndex ?? 0] ?? call;
			return await decideSpawn(event, {
				reports: await readReports(ctx),
				resolve: async (pattern) => {
					const model = await ctx.models.resolve(pattern);
					return model?.id ? model : undefined;
				},
				reserves: reservesFor(pi.pi?.Settings?.instance, event.modelRole),
				// `m1`, `m2`…: modello citato dall'utente nel messaggio.
				requested: (model) => item?.model !== undefined || /^m\d+$/.test(event.agent) || namedByUser(prompt, event.agent, model),
				now: Date.now()
			});
		} catch (error) {
			// Un controllo di comodo non deve mai fermare un lancio.
			console.error("studio-quota:", error);
			return undefined;
		}
	});
}
