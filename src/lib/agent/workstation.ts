import type { MachineChoice } from './machineChoice.ts';

export const systems = ['windows', 'macos', 'linux'] as const;
export const tools = ['omp', 'git', 'node', 'bun', 'cargo', 'dotnet', 'msbuild', 'python3'] as const;
export type Tool = typeof tools[number];
export type System = typeof systems[number];
export interface Environment {
	os: System;
	studio: string;
	tools: { name: Tool; found: boolean; version: string | null; path?: string }[];
}
export interface Workstation {
	machine: MachineChoice;
	environment?: Environment;
}

// La richiesta non lascia mai la finestra. I suggerimenti sono modificabili:
// una citazione di Windows non e' una direttiva per spostare un lavoro.
export function hints(text: string): { os: System | ''; required: Tool[] } {
	const mentioned = systems.filter(os => new RegExp(`\\b${os}\\b`, 'i').test(text));
	const required = tools.filter(tool => new RegExp(`\\b${tool}\\b`, 'i').test(text));
	return { os: mentioned.length === 1 ? mentioned[0] : '', required };
}

export function assess(row: Workstation, os: System | '', required: readonly Tool[]) {
	if (!row.machine.online) return 'offline';
	const env = row.environment;
	if (!env) return 'unknown';
	if (os && env.os !== os) return 'system';
	for (const name of required) {
		const entry = env.tools.find(t => t.name === name);
		if (entry && !entry.found) return 'missing';
	}
	if (required.some(name => !env.tools.find(t => t.name === name)?.version)) return 'unknown';
	return 'compatible';
}

export function alternative(rows: readonly Workstation[], current: string, os: System | '', required: readonly Tool[]) {
	const selected = rows.find(row => row.machine.id === current || row.machine.absoluteId === current);
	if (!selected || assess(selected, os, required) === 'compatible') return undefined;
	return rows.find(row => assess(row, os, required) === 'compatible')?.machine;
}

// Lista positiva anche lato copia: nessun nome macchina, UA completo, errore
// libero o campo ricevuto dal peer deve entrare negli appunti.
export function safeReport(rows: readonly Workstation[], webview: string): string {
	const number = (v?: string | null) => v && /^\d+(?:\.\d+){1,4}$/.test(v) ? v : '?';
	const lines = rows.map(({ environment: env }, index) => {
		const prefix = `#${index + 1}`;
		if (!env) return `${prefix} —`;
		const values = tools.map(name => {
			const tool = env.tools.find(t => t.name === name);
			return `${name}: ${tool?.found === false ? '—' : number(tool?.version)}`;
		});
		return [`${prefix} ${systems.includes(env.os) ? env.os : '?'} · Studio ${number(env.studio)}`, ...values].join('\n');
	});
	const engine = /\b(Edg|Chrome|AppleWebKit)\/(\d+(?:\.\d+){1,4})\b/g;
	const matches = [...webview.matchAll(engine)];
	return [`WebView: ${matches.at(-1)?.[0] ?? '?'}`, ...lines].join('\n\n');
}
