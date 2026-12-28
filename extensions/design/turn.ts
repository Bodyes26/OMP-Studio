// Richiesta dell'utente a cui risponde un salvataggio (SD-017).
//
// Vale il messaggio piu' recente scritto dall'utente nella chat principale. I
// subagenti girano nello stesso processo con una sessione propria: leggono
// quella principale, cosi' il loro lavoro finisce nella stessa versione.
import { promptLine } from "../../src/lib/design/rounds.ts";

interface SessionEntry {
	id?: string;
	type?: string;
	message?: { role?: string; attribution?: string; content?: unknown };
}

export interface TurnSession {
	getSessionId?: () => string;
	getBranch?: () => unknown[];
}

const MAIN = Symbol.for("omp-studio.design-main-session");
type Holder = typeof globalThis & { [MAIN]?: TurnSession };

export function rememberMainSession(session: TurnSession | undefined): void {
	if (session) (globalThis as Holder)[MAIN] = session;
}

export function currentTurn(own: TurnSession | undefined): { turn?: string; turnSession?: string; prompt?: string } {
	const session = (globalThis as Holder)[MAIN] ?? own;
	const entries = (session?.getBranch?.() ?? []) as SessionEntry[];
	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index]!;
		const message = entry.message;
		if (entry.type !== "message" || message?.role !== "user" || (message.attribution && message.attribution !== "user")) continue;
		const content = message.content;
		const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((part: { text?: string }) => part?.text ?? "").join(" ") : "";
		const turnSession = session?.getSessionId?.() ?? "";
		return { turn: `${turnSession}:${entry.id ?? index}`, turnSession, prompt: promptLine(text) || undefined };
	}
	return {};
}
