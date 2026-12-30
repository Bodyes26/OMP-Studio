/** USO-002…007: cosa si conta, cosa resta fuori e come si leggono i conteggi. */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { UsageRow } from '../src/lib/usage/report.ts';

const sent: Array<{ command: string; args: Record<string, unknown> }> = [];
let failing: string | null = null;
Object.assign(globalThis, {
	window: {
		addEventListener() {},
		setTimeout: () => 1,
		clearTimeout() {},
		location: { pathname: '/' },
		__TAURI_INTERNALS__: {
			transformCallback: () => 0,
			invoke(command: string, args: Record<string, unknown>) {
				if (command === failing) return Promise.reject(new Error('rifiutato'));
				sent.push({ command, args });
				return Promise.resolve(null);
			}
		}
	}
});

// Dinamici: i moduli leggono `window` al caricamento, quindi dopo lo shim.
const { invoke } = await import('../src/lib/backend/ipc.ts');
const { flushUsage, noteAnswerSource, setUsageContext, trackAnswer, trackMessage, trackSlash, trackSlashes, trackUsage } =
	await import('../src/lib/usage/track.ts');
const { buildUsageReport, countOf, shiftDay } = await import('../src/lib/usage/report.ts');

async function recorded() {
	await flushUsage();
	const batches = sent.filter((call) => call.command === 'usage_record');
	sent.length = 0;
	return batches.flatMap((call) => call.args.entries as Array<Record<string, unknown>>)
		.map(({ feature, source, detail, project, count }) => [feature, source, detail, project, count]);
}

describe('raccolta', () => {
	beforeEach(async () => {
		failing = null;
		setUsageContext(null, 1);
		await recorded();
	});

	it('un comando conta solo se riesce, e una lettura mai', async () => {
		await invoke('git_commit', {});
		await invoke('git_state_snapshot', {});
		await invoke('git_push', {}, { background: true });
		failing = 'git_pull';
		await assert.rejects(invoke('git_pull', {}));
		assert.deepEqual(await recorded(), [['git_commit', 'main', '', '', 1]]);
	});

	it('del comando con la barra resta il nome; un percorso non e un comando', async () => {
		trackSlash('/btw la password e 1234');
		trackSlash('/Users/maurizio/segreto.txt');
		trackSlash('ciao /new');
		assert.deepEqual(await recorded(), [['chat_slash', 'main', '/btw', '', 1]]);
	});

	it('di un messaggio dal telefono contano il comando in testa e le skill nella frase', async () => {
		trackSlashes('/skill:audit poi /skill:polish su /Users/x/skill:no', 'phone');
		assert.deepEqual(await recorded(), [
			['chat_slash', 'phone', '/skill:audit', '', 1],
			['chat_slash', 'phone', '/skill:polish', '', 1]
		]);
	});

	it('del progetto resta il nome, uguale fra Mac e Windows', async () => {
		trackUsage('project_open', { projectPath: '/Users/m/repos/Studio/' });
		trackUsage('project_open', { projectPath: 'C:\\repos\\studio' });
		assert.deepEqual(await recorded(), [['project_open', 'main', '', 'studio', 2]]);
	});

	it('i messaggi con piu rami aperti contano anche come uso in parallelo', async () => {
		trackMessage();
		setUsageContext('/repos/studio', 2);
		trackMessage({ source: 'phone' });
		assert.deepEqual(await recorded(), [
			['chat_message', 'main', '', '', 1],
			['chat_message', 'phone', '', 'studio', 1],
			['branch_parallel', 'phone', '', 'studio', 1]
		]);
	});

	it('la provenienza di una risposta vale solo per quella domanda', async () => {
		noteAnswerSource('a', 'companion');
		trackAnswer('a', 'answered');
		trackAnswer('a', 'answered');
		trackAnswer('b', 'timeout');
		assert.deepEqual(await recorded(), [
			['ask_answered', 'companion', '', '', 1],
			['ask_answered', 'main', '', '', 1],
			['ask_dismissed', 'auto', 'timeout', '', 1]
		]);
	});

	it('se la scrittura fallisce i conteggi si sommano ai successivi', async () => {
		failing = 'usage_record';
		trackUsage('git_diff');
		await flushUsage();
		failing = null;
		trackUsage('git_diff');
		assert.deepEqual(await recorded(), [['git_diff', 'main', '', '', 2]]);
	});
});

describe('riepilogo', () => {
	const row = (day: string, feature: string, over: Partial<UsageRow> = {}): UsageRow =>
		({ day, feature, source: 'main', detail: '', project: '', count: 1, ...over });
	const data = (firstDay: string | null, rows: UsageRow[]) => ({ enabled: true, firstDay, rows });

	it('i giorni attraversano mese e anno', () => {
		assert.equal(shiftDay('2027-01-01', -1), '2026-12-31');
		assert.equal(shiftDay('2028-02-28', 1), '2028-02-29');
	});

	it('separa periodo e precedente ai confini', () => {
		const report = buildUsageReport([data('2026-12-01', [
			row('2026-12-25', 'git_commit'),
			row('2026-12-19', 'git_commit'),
			row('2026-12-18', 'git_commit', { count: 5 }),
			row('2026-12-11', 'git_commit', { count: 100 })
		])], 7, '2026-12-25');
		const commit = report.features.find((feature) => feature.id === 'git_commit')!;
		assert.deepEqual([commit.count, commit.previous, commit.days, commit.lastDay], [2, 5, 2, '2026-12-25']);
	});

	it('con pochi giorni di dati lo dichiara e non inventa un confronto', () => {
		const report = buildUsageReport([data('2026-12-23', [row('2026-12-23', 'git_commit')])], 30, '2026-12-25');
		assert.equal(report.coveredDays, 3);
		assert.ok(report.features.every((feature) => feature.previous === null));
		assert.equal(report.features.find((feature) => feature.id === 'git_push')!.count, 0);
		assert.equal(buildUsageReport([data(null, [])], 30, '2026-12-25').coveredDays, 0);
	});

	it('unisce le macchine, tiene distinte le provenienze e ignora le funzioni sconosciute', () => {
		const report = buildUsageReport([
			data('2026-12-20', [row('2026-12-25', 'file_open', { detail: 'tree', project: 'studio' })]),
			data('2026-12-24', [
				row('2026-12-25', 'file_open', { detail: 'chat_agent', project: 'studio', count: 3 }),
				row('2026-12-24', 'automation_run', { source: 'auto', project: 'altro' }),
				row('2026-12-25', 'funzione_futura')
			])
		], 7, '2026-12-25');
		assert.equal(countOf(report, 'file_open'), 4);
		assert.deepEqual(report.features.find((feature) => feature.id === 'file_open')!.details,
			[{ id: 'chat_agent', count: 3 }, { id: 'tree', count: 1 }]);
		assert.deepEqual(report.projects, [{ id: 'studio', count: 4 }]);
		assert.equal(report.activeDays, 1);
		assert.deepEqual(report.sources.map((source) => [source.id, source.count]), [['main', 4], ['auto', 1]]);
	});

	it('un messaggio con piu rami aperti vale una sola azione nei totali', () => {
		const report = buildUsageReport([data('2026-12-20', [
			row('2026-12-25', 'chat_message', { source: 'phone', project: 'studio' }),
			row('2026-12-25', 'branch_parallel', { source: 'phone', project: 'studio' })
		])], 7, '2026-12-25');
		assert.equal(countOf(report, 'branch_parallel'), 1);
		assert.deepEqual(report.sources.map((source) => [source.id, source.count]), [['phone', 1]]);
		assert.deepEqual(report.projects, [{ id: 'studio', count: 1 }]);
	});
});
