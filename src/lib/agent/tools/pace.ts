/**
 * Comando originale di una chiamata `bash` (PERF-023).
 *
 * L'estensione `studio-pace.ts` avvolge i comandi pesanti in un blocco
 * `flock` per farli aspettare il proprio turno; omp salva negli argomenti il
 * comando eseguito, quindi il transcript contiene l'involucro. Qui si toglie
 * esattamente quell'involucro, e solo quello: un comando normale torna com'e'.
 *
 * Questa copia e' minima e senza import perche' l'estensione gira in un file
 * autonomo in `~/.omp-studio/extensions` e non puo' importare `src/lib`.
 * `test/studio-pace.test.ts` verifica che le due implementazioni coincidano.
 */

const HEAD_ONE =
	/^\{ if command -v flock >\/dev\/null 2>&1; then flock -n 9 2>\/dev\/null \|\| \{ printf '%s\\n' (?:'(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*") >&2; flock -w \d+ 9 2>\/dev\/null \|\| printf '%s\\n' (?:'(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*") >&2; \}; fi; \{ /;
const HEAD_TWO =
	/^\{ if command -v flock >\/dev\/null 2>&1; then flock -n 9 2>\/dev\/null \|\| flock -n 8 2>\/dev\/null \|\| \{ printf '%s\\n' (?:'(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*") >&2; flock -w \d+ 9 2>\/dev\/null \|\| printf '%s\\n' (?:'(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*") >&2; \}; fi; \{ /;
const TAIL_ONE = /\n\} 9>&-; \} 9>"(?:[^"\\]|\\.)+"$/;
const TAIL_TWO = /\n\} 8>&- 9>&-; \} 9>"(?:[^"\\]|\\.)+" 8>"(?:[^"\\]|\\.)+"$/;

const LEASE = /^\{ __studio_pace=; while [^\n]+\n([\s\S]+)\n\} 9<&-; fi; \} 9< <\("\$OMP_STUDIO_PACE" --studio-pace-lease [A-Za-z0-9_-]+\)$/;

export function originalCommand(command: string | null | undefined): string | undefined {
	if (typeof command !== "string") return undefined;
	const lease = LEASE.exec(command);
	if (lease) return lease[1]!;
	const headTwo = HEAD_TWO.exec(command);
	if (headTwo) {
		const tail = TAIL_TWO.exec(command);
		if (tail && command.length > headTwo[0].length + tail[0].length) {
			return command.slice(headTwo[0].length, command.length - tail[0].length);
		}
		return command;
	}
	const headOne = HEAD_ONE.exec(command);
	if (headOne) {
		const tail = TAIL_ONE.exec(command);
		if (tail && command.length > headOne[0].length + tail[0].length) {
			return command.slice(headOne[0].length, command.length - tail[0].length);
		}
	}
	return command;
}
