// Formato del messaggio utente nel transcript (CMP-036/037, CMP-040..044).
// Il composer serializza le citazioni brevi come «estratto» e quelle lunghe o
// su piu' righe come blocco Markdown con ogni riga prefissata da `> `. Qui si
// separano i blocchi di citazione dal testo per mostrarli compatti (due righe
// espandibili) senza alterare il testo conservato.

export type UserMessagePart =
	| { type: 'text'; text: string }
	| { type: 'quote'; text: string };

const QUOTE_LINE_RE = /^>\s?(.*)$/;

function trimBlankLines(text: string): string {
	return text.replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, '');
}

/** Divide il messaggio utente in testo e blocchi di citazione `> ...`. */
export function parseUserMessageParts(source: string): UserMessagePart[] {
	if (!source) return [];
	const lines = source.split(/\r?\n/);
	const parts: UserMessagePart[] = [];
	let textBuffer: string[] = [];
	let quoteBuffer: string[] | null = null;

	const flushText = () => {
		if (textBuffer.length === 0) return;
		const text = trimBlankLines(textBuffer.join('\n'));
		if (text.trim()) parts.push({ type: 'text', text });
		textBuffer = [];
	};
	const flushQuote = () => {
		if (quoteBuffer === null) return;
		const text = trimBlankLines(quoteBuffer.join('\n'));
		if (text.length > 0) parts.push({ type: 'quote', text });
		quoteBuffer = null;
	};

	for (const line of lines) {
		const match = QUOTE_LINE_RE.exec(line);
		if (match) {
			flushText();
			if (quoteBuffer === null) quoteBuffer = [];
			quoteBuffer.push(match[1]);
		} else {
			flushQuote();
			textBuffer.push(line);
		}
	}
	flushQuote();
	flushText();
	return parts;
}
