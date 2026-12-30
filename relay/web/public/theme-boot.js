// Tema dell'ultima macchina seguita, prima del primo paint: la CSP non ammette
// script inline, quindi la copia di `theme.ts` si rilegge da qui.
(function () {
	try {
		var css = localStorage.getItem('omp-remote-theme-css');
		if (!css) return;
		var light = /color-scheme:light/.test(css);
		// Senza una scelta salvata si segue il sistema: se e' cambiato ad app
		// chiusa, i colori di prima lampeggerebbero. Bastano quelli di app.css.
		var mode = localStorage.getItem('omp-remote-appearance');
		var follows = mode !== 'light' && mode !== 'dark' && mode !== 'studio';
		if (follows && light !== matchMedia('(prefers-color-scheme: light)').matches) return;
		var root = document.documentElement;
		root.style.cssText = css;
		root.dataset.theme = light ? 'light' : 'dark';
	} catch (e) {
		// Storage non disponibile: tema del sistema.
	}
})();
