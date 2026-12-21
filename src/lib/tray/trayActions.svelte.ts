/**
 * Apertura delle superfici del vassoio e semi d'invio dal menu file (R-MI-98).
 *
 * Il menu file e il chip «Vassoio» parlano qui: il pannello e i dialoghi sono
 * montati una volta sola da `FileToolsHost` nella barra di stato.
 */

import type { MachineId } from '#lib/backend/ipc.ts';
import type { TrayItem, TrayKind } from './tray.ts';

export interface TrayProjectFileSeed {
	type: 'project-file';
	machine: MachineId;
	projectPath: string;
	rel: string;
	name: string;
}

export interface TrayFileSeed {
	type: 'file';
	name: string;
	bytes: Uint8Array;
	mimeType: string;
}

export interface TraySnippetSeed {
	type: 'snippet';
	text: string;
}

export interface TrayPhotoSeed {
	type: 'photo';
	name: string;
	bytes: Uint8Array;
	mimeType: string;
}

export type TraySendSeed = TrayProjectFileSeed | TrayFileSeed | TraySnippetSeed | TrayPhotoSeed;

class TrayUI {
	panelOpen = $state(false);
	sendOpen = $state(false);
	sendSeed = $state<TraySendSeed | null>(null);
	preview = $state<{ item: TrayItem; bytes: Uint8Array } | null>(null);
	saveItem = $state<TrayItem | null>(null);

	openPanel(): void {
		this.panelOpen = true;
	}

	closePanel(): void {
		this.panelOpen = false;
	}

	openSend(seed: TraySendSeed | null = null): void {
		this.sendSeed = seed;
		this.sendOpen = true;
	}

	closeSend(): void {
		this.sendOpen = false;
		this.sendSeed = null;
	}

	openPreview(item: TrayItem, bytes: Uint8Array): void {
		this.preview = { item, bytes };
	}

	closePreview(): void {
		this.preview = null;
	}

	openSave(item: TrayItem): void {
		this.saveItem = item;
	}

	closeSave(): void {
		this.saveItem = null;
	}
}

export const trayUI = new TrayUI();

/** Voce del menu file per inviare il file scelto senza aprire prima il pannello. */
export function openTraySendProjectFile(
	machine: MachineId,
	projectPath: string,
	rel: string,
	name: string
): void {
	trayUI.openSend({ type: 'project-file', machine, projectPath, rel, name });
}

export function isTrayKind(value: string): value is TrayKind {
	return value === 'file' || value === 'snippet' || value === 'photo';
}
