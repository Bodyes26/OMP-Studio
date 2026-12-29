// Timer rimasti accesi dopo l'ultimo test.
//
// Gli store dell'app sono singleton: lasciano timer di riprova o di cache (fino
// a 30 secondi) che nessun test aspetta, ma che tengono in vita il processo e
// quindi la suite. Finiti tutti i test del file, quei timer smettono di tenerlo
// acceso. Durante i test non cambia nulla: i timer scattano come sempre.
import { after } from 'node:test';

if (process.env.NODE_TEST_CONTEXT) {
	const pending = new Set();
	for (const name of ['setTimeout', 'setInterval']) {
		const start = globalThis[name];
		globalThis[name] = Object.defineProperties(function (callback, delay, ...args) {
			const timer = start(callback, delay, ...args);
			pending.add(timer);
			return timer;
		}, Object.getOwnPropertyDescriptors(start));
	}
	after(() => {
		for (const timer of pending) timer.unref();
	});
}
