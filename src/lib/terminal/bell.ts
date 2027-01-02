/** Beep del campanello ANSI: lo stesso suono del terminale e della prova nelle Impostazioni. */
export function ringBell(context: AudioContext): void {
	const oscillator = context.createOscillator();
	const gain = context.createGain();
	oscillator.type = 'sine';
	oscillator.frequency.value = 880;
	gain.gain.value = 0.05;
	oscillator.connect(gain).connect(context.destination);
	oscillator.start();
	oscillator.stop(context.currentTime + 0.08);
}
