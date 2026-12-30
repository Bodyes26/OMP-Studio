/**
 * Nome Git di un ramo ricavato da un testo libero (RAM-030): il titolo scritto
 * dal modello veloce oppure, se non risponde, le parole del primo messaggio.
 */

const MAX_LENGTH = 40;
const FALLBACK = 'nuovo-lavoro';

/** Parole che non dicono niente del lavoro, in italiano e in inglese. */
const STOP_WORDS = new Set(
	('il lo la i gli le un uno una di del dello della dei degli delle da dal dalla in nel nella con su sul sulla ' +
		'per e o a al alla allo che mi ci si non the a an of to in on at for and or with from this that please').split(' ')
);

function words(text: string): string[] {
	return text
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim()
		.split(' ')
		.filter(Boolean);
}

function join(parts: readonly string[]): string {
	let name = '';
	for (const part of parts) {
		const next = name ? `${name}-${part}` : part.slice(0, MAX_LENGTH);
		if (next.length > MAX_LENGTH) break;
		name = next;
	}
	return name;
}

/** `Login AD` -> `login-ad`; stringa vuota se non resta niente di utilizzabile. */
export function branchNameFromTitle(title: string): string {
	return join(words(title));
}

/** Ripiego senza modello: le prime parole utili del messaggio, senza il verbo. */
export function branchNameFromPrompt(prompt: string): string {
	const firstLine = prompt.split(/\r?\n/).find((line) => words(line).length > 0) ?? '';
	const useful = words(firstLine).filter((word) => !STOP_WORDS.has(word));
	const subject = useful.length > 2 ? useful.slice(1) : useful;
	return join(subject.slice(0, 3)) || FALLBACK;
}

/** Git su macOS e Windows non distingue le maiuscole dei rami su disco. */
export function uniqueBranchName(name: string, taken: Iterable<string>): string {
	const used = [...taken].map((entry) => entry.toLowerCase());
	// `a` e `a/b` non possono convivere: un nome e' occupato anche da una cartella.
	const free = (candidate: string) =>
		!used.some((entry) => entry === candidate || entry.startsWith(`${candidate}/`));
	if (free(name)) return name;
	let index = 2;
	while (!free(`${name}-${index}`)) index += 1;
	return `${name}-${index}`;
}
