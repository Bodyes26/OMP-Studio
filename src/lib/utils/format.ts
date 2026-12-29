/**
 * Formatta un conteggio numerico di token in forma leggibile (es: 1.2k, 1.5M).
 */
export function formatTokens(count?: number): string {
	if (typeof count !== 'number') return '0';
	// Da 999.950 in su un decimale arrotonda a «1000.0k».
	if (count >= 999_950) return `${(count / 1_000_000).toFixed(1)}M`;
	if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
	return String(count);
}

export function compactText(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

export function clipLine(text: string, max: number, trimCut = false): string {
	const compact = compactText(text);
	if (compact.length <= max) return compact;
	const prefix = compact.slice(0, max - 1);
	return `${trimCut ? prefix.trimEnd() : prefix}…`;
}
