import { mount } from 'svelte';
import App from './App.svelte';
import { initViewportSync } from './viewport.ts';
import { getLanguage } from './i18n.ts';
import { i18n as studioI18n } from '#lib/i18n/i18n.svelte.ts';

// I componenti condivisi con Studio (ruoli, modelli, domande) leggono la lingua
// dallo store di Studio, che la passa a Paraglide: la strategia `baseLocale`
// ignorava `setLocale` e quei testi restavano in inglese.
studioI18n.setPreference(getLanguage());

initViewportSync();

const target = document.getElementById('app');
if (target) {
	mount(App, { target });
}

if ('serviceWorker' in navigator) {
	window.addEventListener('load', () => {
		navigator.serviceWorker.register('/sw.js').catch((err) => {
			console.warn('Service Worker non registrato:', err);
		});
	});
}
