import { invoke, isTauri, listen } from '#lib/backend/ipc.ts';
import { projectStore } from './projects.svelte';
import type { PerformanceSettings } from './settings.svelte';

export interface PaceJob {
	id: string;
	toolCallId: string;
	ownerKind: 'agent' | 'terminal';
	ownerId: number;
	projectId: string;
	laneId?: string;
	cwd: string;
	command: string;
	queuedAt: number;
	startedAt: number | null;
	endedAt: number | null;
	reason: 'normal' | 'forced' | 'timeout' | 'cancelled';
	waitSeconds: number;
}

interface Snapshot {
	revision: number;
	jobs: PaceJob[];
	history: PaceJob[];
	limit: number;
	mode: PerformanceSettings['heavyCommands'];
	totalBytes: number;
	availableBytes: number;
}

export function paceProject(job: PaceJob): string {
	const project = projectStore.localProjects.find((p) => p.id === job.projectId);
	return project?.label || project?.name || job.cwd.split(/[\\/]/).filter(Boolean).at(-1) || job.projectId;
}

export function paceDuration(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

class Pace {
	jobs = $state.raw<PaceJob[]>([]);
	history = $state.raw<PaceJob[]>([]);
	limit = $state(0);
	mode = $state<Snapshot['mode']>('auto');
	totalBytes = $state(0);
	availableBytes = $state(0);
	now = $state(Date.now());
	ready = $state(false);
	private revision = -1;
	private clock?: number;

	private apply(snapshot: Snapshot) {
		// Una risposta IPC iniziale puo' arrivare dopo un evento piu' recente.
		if (snapshot.revision < this.revision) return;
		this.ready = true;
		this.totalBytes = snapshot.totalBytes;
		this.availableBytes = snapshot.availableBytes;
		if (snapshot.revision === this.revision) return;
		this.revision = snapshot.revision;
		this.jobs = snapshot.jobs;
		this.history = snapshot.history;
		this.limit = snapshot.limit;
		this.mode = snapshot.mode;
		this.now = Date.now();
		if (snapshot.jobs.length && !this.clock) {
			this.clock = window.setInterval(() => { this.now = Date.now(); }, 1000);
		} else if (!snapshot.jobs.length) this.stopClock();
	}

	private stopClock() {
		clearInterval(this.clock);
		this.clock = undefined;
	}

	async refresh() {
		if (!isTauri()) return;
		try {
			this.apply(await invoke<Snapshot>('pace_snapshot'));
		} catch (error) {
			this.ready = false;
			console.warn('pace_snapshot', error);
		}
	}

	connect() {
		if (!isTauri()) return () => {};
		let closed = false;
		const off = listen<Snapshot>('pace:changed', ({ payload }) => this.apply(payload));
		void off.then(() => { if (!closed) void this.refresh(); }, (error) => console.warn('pace:changed', error));
		return () => {
			closed = true;
			void off.then((stop) => stop(), () => {});
			this.stopClock();
			this.revision = -1;
		};
	}

	async act(id: string, action: 'force' | 'cancel') {
		await invoke<void>('pace_action', { id, action });
	}
}

export const pace = new Pace();
