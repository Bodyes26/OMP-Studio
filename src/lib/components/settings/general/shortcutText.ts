import { m } from '#lib/paraglide/messages.js';
import { formatCaptureShortcut } from '#lib/shortcuts/captureShortcut.ts';
import { IS_MAC } from '#lib/utils/platform.ts';

/** La combinazione come si scrive in una frase, con «Spazio» nella lingua scelta. */
export function shortcutText(accelerator: string): string {
	return formatCaptureShortcut(accelerator, IS_MAC).replace('Space', m.stg_shortcut_space());
}
