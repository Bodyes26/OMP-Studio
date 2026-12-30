/** R-REM-48: senza una scelta salvata l'aspetto segue il sistema. */
import './setup.ts';
import { describe, expect, it } from 'bun:test';
import type { RemoteTheme } from '../../src/protocol.ts';

let notify: (event: { matches: boolean }) => void = () => {};
const globals = globalThis as unknown as Record<string, unknown>;
const previous = globals.matchMedia;
globals.matchMedia = () => ({
	matches: true,
	addEventListener: (_: string, listener: typeof notify) => { notify = listener; }
});
const { appearance } = await import('../src/appearance.svelte.ts');
globals.matchMedia = previous;

const studioDark: RemoteTheme = {
	bgBase: '#131313', bgSunken: '#0a0a0a', brandH: 200, brandC: 0.1, warnH: 75, warnC: 0.15, isLight: false
};

describe('Aspetto di Remote', () => {
	it('segue il sistema con le tinte di Studio e cambia ad app aperta', () => {
		expect(appearance.mode).toBe('system');
		expect(appearance.resolve(studioDark)).toMatchObject({ isLight: true, brandH: 200 });
		expect(appearance.resolve(null)?.isLight).toBe(true);
		notify({ matches: false });
		expect(appearance.resolve(studioDark)).toBe(studioDark);
	});

	it('una scelta esplicita vince sul sistema', () => {
		notify({ matches: true });
		appearance.mode = 'studio';
		expect(appearance.resolve(studioDark)).toBe(studioDark);
		appearance.mode = 'dark';
		expect(appearance.resolve({ ...studioDark, isLight: true })?.isLight).toBe(false);
	});
});
