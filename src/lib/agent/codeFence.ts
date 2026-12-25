/**
 * Blocchi di codice Markdown letti riga per riga: chiude solo una recinzione
 * dello stesso carattere, lunga almeno quanto quella di apertura.
 */
export class CodeFence {
	#marker = '';

	get open(): boolean {
		return this.#marker !== '';
	}

	/** Vero se la riga appartiene a un blocco, recinzioni comprese. */
	take(line: string): boolean {
		const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
		if (!match) return this.open;
		const [, marker, rest] = match;
		if (!this.open) {
			// "```a```" su una riga sola e' codice in linea.
			if (marker[0] === '`' && rest.includes('`')) return false;
			this.#marker = marker;
		} else if (marker[0] === this.#marker[0] && marker.length >= this.#marker.length && !rest.trim()) {
			this.#marker = '';
		}
		return true;
	}
}
