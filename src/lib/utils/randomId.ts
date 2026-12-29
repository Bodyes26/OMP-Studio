/** I WebView senza randomUUID conservano il formato di ripiego del chiamante. */
export function randomUUID(): string | undefined {
	return typeof globalThis.crypto?.randomUUID === 'function' ? crypto.randomUUID() : undefined;
}
