/** PERF-021. Solo numeri: niente DOM, testo, nomi di sessione o contenuto dei tasti. */
interface Sample {
	n: number;
	sum: number;
	max: number;
	bins?: Record<number, number>;
	over100?: number;
}

// Istogramma sparso in ms: si somma fra finestre senza fare la media dei p95.
// Il massimo resta esatto anche per blocchi oltre l'ultimo intervallo.
export class PerfWindow {
	private readonly samples = new Map<string, Sample>();

	add(name: string, value: number, latency = false): void {
		let sample = this.samples.get(name);
		if (!sample) {
			if (this.samples.size >= 128) return;
			sample = { n: 0, sum: 0, max: value };
			this.samples.set(name, sample);
		}
		sample.n++;
		sample.sum += value;
		if (value > sample.max) sample.max = value;
		if (!latency) return;
		const bins = sample.bins ??= {};
		const bucket = Math.min(2001, Math.ceil(value));
		bins[bucket] = (bins[bucket] ?? 0) + 1;
		if (value > 100) sample.over100 = (sample.over100 ?? 0) + 1;
	}

	drain(): string | null {
		if (!this.samples.size) return null;
		const text = JSON.stringify(Object.fromEntries(this.samples));
		this.samples.clear();
		return text;
	}
}

export interface Responsiveness {
	load(lanes: number, children: number): void;
	stop(): void;
}

export function observeResponsiveness(samples: PerfWindow, publish: () => void): Responsiveness {
	let active = false;
	let group = '0:0';
	let last = 0;
	let frame = 0;
	let until = 0;
	let frameMetric = `frame.ms@${group}`;
	const pending: { start: number; metric: string }[] = [];
	function request() {
		if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
	}
	function tick() {
		frame = 0;
		const now = performance.now();
		if (last) samples.add(frameMetric, now - last, true);
		for (const input of pending) samples.add(input.metric, now - input.start, true);
		pending.length = 0;
		last = 0;
		if (active || now < until) {
			last = now;
			request();
		}
	}
	function input(event: Event) {
		if (!event.isTrusted || document.hidden) return;
		const now = performance.now();
		// Alcuni WebKit forniscono il tempo Unix anziche' quello relativo alla pagina.
		const start = event.timeStamp > 1e12 ? event.timeStamp - performance.timeOrigin : event.timeStamp;
		if (start > 0 && start <= now && pending.length < 128) {
			pending.push({ start, metric: `${event.type}.ms@${group}` });
		}
		until = now + 500;
		request();
	}
	function stopFrame() {
		if (frame) cancelAnimationFrame(frame);
		frame = last = until = pending.length = 0;
	}
	function visibility() {
		stopFrame();
		if (document.hidden) publish();
		else if (active) request();
	}
	const events = ['keydown', 'input', 'pointerdown'];
	for (const name of events) document.addEventListener(name, input, true);
	document.addEventListener('visibilitychange', visibility);
	const timer = window.setInterval(publish, 15_000);
	return {
		load(lanes: number, children: number) {
			const next = `${lanes}:${children}`;
			if (next === group) return;
			group = next;
			frameMetric = `frame.ms@${group}`;
			active = lanes + children > 0;
			if (active) request();
		},
		stop() {
			stopFrame();
			clearInterval(timer);
			for (const name of events) document.removeEventListener(name, input, true);
			document.removeEventListener('visibilitychange', visibility);
		}
	};
}
