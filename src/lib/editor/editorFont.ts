import { settingsStore, withFontFamily } from '#lib/stores/settings.svelte.ts';

// Stack letterale: Monaco misura i caratteri anche via canvas, dove
// `var(--font-mono)` non viene risolto.
const MONO_FONT = '"JetBrainsMono Nerd Font", "JetBrains Mono NF", "JetBrainsMonoNerdFont", "CaskaydiaCove Nerd Font", "CaskaydiaMono Nerd Font", "CaskaydiaCove NF", "Cascadia Code NF", "CascadiaMono NF", "Symbols Nerd Font Mono", "Symbols Nerd Font", "FiraCode Nerd Font", "MesloLGS NF", "Hack Nerd Font", "JetBrains Mono Variable", "JetBrains Mono", "Cascadia Code", "Cascadia Mono", Consolas, monospace';

/** Font family effettiva dell'editor: Monaco e l'anteprima delle Impostazioni usano la stessa. */
export function editorFontFamily(preferred: string = settingsStore.editor.fontFamily): string {
	return withFontFamily(preferred, MONO_FONT);
}
