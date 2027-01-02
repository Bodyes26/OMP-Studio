import { IS_MAC } from '#lib/utils/platform.ts';
import { settingsStore, withFontFamily } from '#lib/stores/settings.svelte.ts';

// Deve essere uno stack di font letterale: xterm/Monaco lo usano anche per
// `ctx.font` su canvas, dove `var(--font-mono)` e' invalido e provoca il
// fallback a un font proporzionale (glifi sfalsati e larghezze errate).
// 'Studio Mono NF' e' il Nerd bundlato via @font-face (vedi app.css): su
// macOS WebKit non disegna i glifi Private Use dei font di sistema nel
// canvas, quindi va primo; altrove resta un fallback dopo i Nerd locali.
const BUNDLED_NF = '"Studio Mono NF"';
const MONO_FONT = IS_MAC
	? `${BUNDLED_NF}, "BlexMono Nerd Font Propo", "BlexMono Nerd Font Mono", "BlexMono Nerd Font", "IBMPlexMono Nerd Font Propo", "JetBrainsMono Nerd Font", "CaskaydiaCove Nerd Font", "FiraCode Nerd Font Mono", "FiraCode Nerd Font", "Hack Nerd Font Mono", "Hack Nerd Font", "MesloLGS NF", "Symbols Nerd Font Mono", "Symbols Nerd Font", Menlo, monospace`
	: `"BlexMono Nerd Font Propo", "BlexMono Nerd Font Mono", "BlexMono Nerd Font", "IBMPlexMono Nerd Font Propo", "JetBrainsMono Nerd Font", "CaskaydiaCove Nerd Font", "Symbols Nerd Font Mono", "Symbols Nerd Font", "Cascadia Mono", Consolas, ${BUNDLED_NF}, monospace`;

/** Font family effettiva: la preferenza dell'utente in testa, lo stack del
 *  guscio come fallback (glifi Nerd Font per icone e powerline della TUI). */
export function terminalFontFamily(preferred: string = settingsStore.terminal.fontFamily): string {
	return withFontFamily(preferred, MONO_FONT);
}
