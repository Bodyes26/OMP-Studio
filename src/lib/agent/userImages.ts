import { hashText } from './turnHeadsUp.ts';

export interface ImageRef {
	image: number;
	start: number;
	end: number;
}

type Photo = { data: string };
const storageKey = 'studio.chat.imageRefs.v1';
let recent: Map<string, ImageRef[]> | undefined;

// Lo storico omp conserva testo e foto separati, non i segmenti. Su disco
// restano solo posizioni e indici, mai copie dei prompt o delle immagini.
function index() {
	if (!recent) {
		try {
			recent = new Map(JSON.parse(localStorage.getItem(storageKey) ?? '[]'));
		} catch {
			recent = new Map();
		}
	}
	return recent;
}

function key(text: string, photos: readonly Photo[]) {
	// Distingue lo stesso testo con foto diverse senza percorrere MB di base64.
	return [hashText(text), ...photos.map(({ data }) => {
		const mid = data.length >>> 1;
		return `${data.length}:${hashText(data.slice(mid, mid + 128) + data.slice(-128))}`;
	})].join('/');
}

export function rememberImageRefs(message: string, photos: readonly Photo[], draft: string, refs: ImageRef[]) {
	const text = message.trim();
	const id = key(text, photos);
	const cache = index();
	const removed = cache.delete(id);
	// La citazione a margine precede la bozza, le note la seguono.
	const position = text.indexOf(draft.trim());
	if (refs.length && position >= 0) {
		const offset = position - (draft.length - draft.trimStart().length);
		cache.set(id, refs.map(({ image, start, end }) => ({ image, start: start + offset, end: end + offset })));
		if (cache.size > 400) cache.delete(cache.keys().next().value!);
	} else if (!removed) return;
	try {
		localStorage.setItem(storageKey, JSON.stringify([...cache]));
	} catch {
		// Se il salvataggio locale non e' disponibile, la chat aperta resta utilizzabile.
	}
}

export function imageRefs(message: string, photos: readonly Photo[]): ImageRef[] {
	if (!photos.length) return [];
	const refs = index().get(key(message.trim(), photos));
	if (!refs) return [];
	const leading = message.length - message.trimStart().length;
	return leading ? refs.map(r => ({ image: r.image, start: r.start + leading, end: r.end + leading })) : refs;
}
