import type { RemoteTheme } from '../../src/protocol.ts';

type Mode = 'studio' | 'light' | 'dark';
const key = 'omp-remote-appearance';

function initialMode(): Mode {
	try {
		const saved = localStorage.getItem(key);
		if (saved === 'light' || saved === 'dark') return saved;
	} catch { /* Archivio locale non disponibile. */ }
	return 'studio';
}

class Appearance {
	private selected = $state<Mode>(initialMode());

	get mode() { return this.selected; }
	set mode(value: Mode) {
		this.selected = value;
		try { localStorage.setItem(key, value); } catch { /* Resta valido per questa sessione. */ }
	}

	resolve(theme: RemoteTheme | null): RemoteTheme | null {
		if (this.mode === 'studio') return theme;
		const isLight = this.mode === 'light';
		if (theme?.isLight === isLight) return theme;
		return {
			...(theme ?? { brandH: 355, brandC: 0.19, warnH: 75, warnC: 0.15 }),
			isLight,
			bgBase: isLight ? 'oklch(0.965 0.002 260)' : 'oklch(0.185 0 0)',
			bgSunken: isLight ? 'oklch(0.985 0 0)' : 'oklch(0.155 0 0)'
		};
	}
}

export const appearance = new Appearance();
