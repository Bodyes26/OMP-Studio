/**
 * File multimediali generati da omp (`media.*` dentro `eval`, omp 19.9+).
 * Il risultato della cella ne porta i percorsi in `details.mediaPaths`; le
 * immagini gia' presenti nel risultato non ci sono.
 */
import type { AgentToolResult } from '../wire';
import { asRecord, strList } from './types';

export type MediaKind = 'audio' | 'video' | 'image' | 'model';

const MEDIA: Record<string, readonly [MediaKind, string]> = {
	mp3: ['audio', 'audio/mpeg'],
	m4a: ['audio', 'audio/mp4'],
	aac: ['audio', 'audio/aac'],
	wav: ['audio', 'audio/wav'],
	flac: ['audio', 'audio/flac'],
	ogg: ['audio', 'audio/ogg'],
	oga: ['audio', 'audio/ogg'],
	opus: ['audio', 'audio/ogg'],
	mp4: ['video', 'video/mp4'],
	m4v: ['video', 'video/mp4'],
	mov: ['video', 'video/quicktime'],
	webm: ['video', 'video/webm'],
	svg: ['image', 'image/svg+xml'],
	png: ['image', 'image/png'],
	jpg: ['image', 'image/jpeg'],
	jpeg: ['image', 'image/jpeg'],
	gif: ['image', 'image/gif'],
	webp: ['image', 'image/webp'],
	glb: ['model', 'model/gltf-binary'],
	gltf: ['model', 'model/gltf+json'],
	obj: ['model', 'model/obj'],
	stl: ['model', 'model/stl'],
	ply: ['model', 'model/ply'],
	fbx: ['model', 'application/octet-stream']
};

export function mediaExtension(path: string): string {
	return /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? '';
}

export function mediaMime(path: string): string {
	return MEDIA[mediaExtension(path)]?.[1] ?? 'application/octet-stream';
}

export interface GeneratedMedia {
	path: string;
	/** `null`: formato che Studio non sa mostrare (USDZ, PDF); resta il nome del file. */
	kind: MediaKind | null;
	origin?: string;
}

interface MediaSource {
	toolName: string;
	running: boolean;
	result?: AgentToolResult;
	origin?: string;
}

/** Percorsi delle celle finite, una volta sola: una cella puo' riusare il file di un'altra. */
export function generatedMedia(entries: readonly MediaSource[]): GeneratedMedia[] {
	const found = new Map<string, GeneratedMedia>();
	for (const { toolName, running, result, origin } of entries) {
		if (toolName !== 'eval' || running) continue;
		for (const path of strList(asRecord(result?.details)?.mediaPaths)) {
			found.set(path, { path, kind: MEDIA[mediaExtension(path)]?.[0] ?? null, origin });
		}
	}
	return [...found.values()];
}
