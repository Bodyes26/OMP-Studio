// Richiesta dell'utente a cui risponde un salvataggio (SD-017).
//
// Vale l'ultimo messaggio o risposta ad ask nella chat principale. I
// subagenti girano nello stesso processo con una sessione propria: leggono
// quella principale, cosi' il loro lavoro finisce nella stessa versione.
import { promptLine } from "../../src/lib/design/rounds.ts";

interface SessionEntry {
	id?: string;
	type?: string;
	timestamp?: string | number;
	customType?: string;
	message?: {
		role?: string;
		attribution?: string;
		content?: unknown;
		toolName?: string;
		isError?: boolean;
		details?: { answers?: unknown[]; delegated?: boolean; timedOut?: boolean; results?: { timedOut?: boolean }[] };
	};
}

export interface TurnSession {
	getSessionId?: () => string;
	getBranch?: () => unknown[];
	getArtifactsDir?: () => string | null | undefined;
	getSessionFile?: () => string | null | undefined;
}

const MAIN = Symbol.for("omp-studio.design-main-session");
type Holder = typeof globalThis & { [MAIN]?: TurnSession };

export function rememberMainSession(session: TurnSession | undefined): void {
	if (session) (globalThis as Holder)[MAIN] = session;
}

export function mainSession(): TurnSession | undefined {
	return (globalThis as Holder)[MAIN];
}

function isAskAnswer(entry: SessionEntry): boolean {
	if (entry.type === "custom_message") return entry.customType === "studio-ask-answer";
	const message = entry.message;
	if (entry.type !== "message" || message?.role !== "toolResult" || message.toolName !== "ask" || message.isError) return false;
	const details = message.details;
	if (details?.timedOut || details?.results?.some(result => result.timedOut)) return false;
	// Studio aggiunge delegated anche agli invii senza campi (es. richiesta di chiarimento).
	return details?.answers?.length !== 0 || details.delegated !== undefined;
}

/** `since`: quando l'utente ha scritto quel messaggio, in millisecondi. */
export function currentTurn(own: TurnSession | undefined, promptLimit = 80): { turn?: string; turnSession?: string; prompt?: string; since?: number } {
	const session = mainSession() ?? own;
	const entries = (session?.getBranch?.() ?? []) as SessionEntry[];
	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index]!;
		const message = entry.message;
		const user = entry.type === "message" && message?.role === "user" && (!message.attribution || message.attribution === "user");
		if (!user && !isAskAnswer(entry)) continue;
		// Non copiare dati del modulo o allegati nel titolo e nell'archivio Git.
		const content = user ? message.content : undefined;
		const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((part: { text?: string }) => part?.text ?? "").join(" ") : "";
		const turnSession = session?.getSessionId?.() ?? "";
		const since = entry.timestamp === undefined ? NaN : new Date(entry.timestamp).getTime();
		return { turn: `${turnSession}:${entry.id ?? index}`, turnSession, prompt: promptLine(text, promptLimit) || undefined, since: Number.isNaN(since) ? undefined : since };
	}
	return {};
}
