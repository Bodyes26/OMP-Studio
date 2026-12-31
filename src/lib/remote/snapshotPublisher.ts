export interface PendingSnapshot {
	key: string;
	send: () => Promise<void>;
}

/**
 * Un invio alla volta e solo l'ultimo stato in attesa, anche con un bridge lento.
 * La chiave (e il testo da inviare) si compone solo al momento dell'invio, non a
 * ogni cambio dentro l'attesa.
 */
export function snapshotPublisher() {
	let sent: string | undefined;
	let pending: (() => PendingSnapshot) | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let deadline = 0;
	let busy = false;
	let generation = 0;

	async function flush() {
		if (busy || !pending || timer !== undefined) return;
		const next = pending();
		pending = undefined;
		if (next.key === sent) return;
		const current = generation;
		busy = true;
		try {
			await next.send();
			if (current === generation) sent = next.key;
		} catch (error) {
			// Una sola delle due destinazioni potrebbe aver ricevuto il nuovo stato.
			sent = undefined;
			console.warn('[remote] publishState fallito:', error);
		} finally {
			busy = false;
			void flush();
		}
	}

	function cancelPending() {
		clearTimeout(timer);
		timer = undefined;
		pending = undefined;
		deadline = 0;
	}

	return {
		schedule(snapshot: () => PendingSnapshot) {
			const alreadyDue = pending && timer === undefined;
			pending = snapshot;
			if (alreadyDue) return;
			// A raffica continua non spostare mai la scadenza oltre 1,5 s.
			const now = Date.now();
			if (!deadline) deadline = now + 1500;
			clearTimeout(timer);
			const delay = Math.min(400, deadline - now);
			if (delay <= 0) {
				timer = undefined;
				deadline = 0;
				void flush();
				return;
			}
			timer = setTimeout(() => {
				timer = undefined;
				deadline = 0;
				void flush();
			}, delay);
		},
		reset() {
			generation++;
			sent = undefined;
			cancelPending();
		}
	};
}
