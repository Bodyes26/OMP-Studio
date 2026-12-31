// Turni di lavoro del Laboratorio (PERF-022): pochi giri per corsia e il worker
// condiviso prima a chi l'utente sta guardando. Niente rune: si provano in Node.

/**
 * Una coda a un lavoro per volta. Alla fine di ciascuno parte il primo che in
 * quel momento e' urgente, altrimenti il piu' vecchio: l'urgenza si chiede al
 * momento della scelta, perche' la corsia visibile puo' cambiare in attesa.
 */
export function createPriorityQueue(): <T>(task: () => Promise<T>, urgent: () => boolean) => Promise<T> {
	const waiting: Array<{ urgent: () => boolean; start: () => Promise<void> }> = [];
	let busy = false;

	async function pump(): Promise<void> {
		busy = true;
		while (waiting.length > 0) {
			const index = waiting.findIndex((job) => job.urgent());
			const [job] = waiting.splice(Math.max(0, index), 1);
			await job!.start();
		}
		busy = false;
	}

	return <T>(task: () => Promise<T>, urgent: () => boolean): Promise<T> => {
		const { promise, resolve, reject } = Promise.withResolvers<T>();
		waiting.push({ urgent, start: () => Promise.resolve().then(task).then(resolve, reject) });
		if (!busy) void pump();
		return promise;
	};
}

interface Batch {
	/** `null`: snapshot completo. */
	paths: Set<string> | null;
	forAgent: boolean;
	done: PromiseWithResolvers<void>;
}

/**
 * Un giro alla volta: cio' che arriva mentre si lavora si unisce in un solo giro
 * successivo, che rilegge tutti i percorsi toccati. Due giri sovrapposti
 * potevano applicare uno snapshot vecchio sopra uno nuovo.
 */
export class CoalescedRounds {
	private readonly run: (paths: string[] | undefined, forAgent: boolean) => Promise<void>;
	private next: Batch | null = null;
	private running = false;

	constructor(run: (paths: string[] | undefined, forAgent: boolean) => Promise<void>) {
		this.run = run;
	}

	/** Si risolve a giro concluso: quello che comprende questa richiesta. */
	request(paths: string[] | undefined, forAgent: boolean): Promise<void> {
		const partial = paths && paths.length > 0 ? paths : null;
		const batch = (this.next ??= {
			paths: new Set<string>(),
			forAgent: false,
			done: Promise.withResolvers<void>()
		});
		batch.forAgent ||= forAgent;
		if (!partial) batch.paths = null;
		else if (batch.paths) for (const path of partial) batch.paths.add(path);
		if (!this.running) void this.drain();
		return batch.done.promise;
	}

	/** Scarta il giro non ancora partito: chi lo aspettava prosegue. */
	clear(): void {
		this.next?.done.resolve();
		this.next = null;
	}

	private async drain(): Promise<void> {
		this.running = true;
		while (this.next) {
			const batch = this.next;
			this.next = null;
			try {
				await this.run(batch.paths ? [...batch.paths] : undefined, batch.forAgent);
				batch.done.resolve();
			} catch (error) {
				batch.done.reject(error);
			}
		}
		this.running = false;
	}
}
