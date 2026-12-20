/**
 * RAM-025: monitoraggio GitHub Actions.
 *
 * Regole pure: un esito esiste solo quando GitHub lo dichiara; la prima
 * lettura è una base senza notifiche; successo ed errore seguono preferenze
 * per progetto e workflow; commit e job fallito sono ricavati dai dati reali.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	ActionRunTracker,
	actionCommitShort,
	actionFinished,
	actionNotificationKind,
	actionOutcome,
	commitUrlForRun,
	findFailedJobName,
	isStudioRepoSlug,
	knownWorkflowNames,
	resolveWorkflowPrefs,
	sanitizeGithubActionProjects,
	type GithubActionJob,
	type GithubActionProjectPrefs,
	type GithubActionRun,
	type GithubActionWorkflow
} from '../src/lib/stores/githubActions.ts';
import { DEFAULT_SETTINGS, parseSettings } from '../src/lib/stores/settings.svelte.ts';

function run(overrides: Partial<GithubActionRun> = {}): GithubActionRun {
	return {
		id: 1,
		name: 'Nightly multipiattaforma',
		runNumber: 248,
		status: 'completed',
		conclusion: 'success',
		url: 'https://github.com/owner/repo/actions/runs/1',
		event: 'workflow_dispatch',
		headSha: 'a72f91c1234567890',
		headBranch: 'main',
		createdAt: '2026-12-20T10:00:00Z',
		source: 'cloud',
		...overrides
	};
}

describe('Esito GitHub Actions senza presunzioni', () => {
	it('solo completed con conclusione dichiarata è un esito finito', () => {
		assert.equal(actionOutcome(run({ status: 'in_progress', conclusion: null })), 'running');
		assert.equal(actionOutcome(run({ status: 'queued', conclusion: null })), 'queued');
		assert.equal(actionOutcome(run({ status: 'completed', conclusion: null })), 'unknown');
		assert.equal(actionFinished(run({ status: 'completed', conclusion: null })), false);
		assert.equal(actionFinished(run({ status: 'in_progress', conclusion: 'success' })), false);
	});

	it('distingue successo, errore e conclusioni neutre', () => {
		assert.equal(actionOutcome(run({ conclusion: 'success' })), 'success');
		assert.equal(actionOutcome(run({ conclusion: 'failure' })), 'failure');
		assert.equal(actionOutcome(run({ conclusion: 'timed_out' })), 'failure');
		assert.equal(actionOutcome(run({ conclusion: 'startup_failure' })), 'failure');
		assert.equal(actionOutcome(run({ conclusion: 'cancelled' })), 'cancelled');
		assert.equal(actionOutcome(run({ conclusion: 'skipped' })), 'skipped');
		assert.equal(actionOutcome(run({ conclusion: 'neutral' })), 'neutral');
		assert.equal(actionOutcome(run({ conclusion: 'qualcosa_di_nuovo' })), 'unknown');
	});
});

describe('Preferenze per progetto e workflow', () => {
	it('default: successo solo per Studio, errore eredita il vecchio interruttore', () => {
		assert.deepEqual(resolveWorkflowPrefs(undefined, 'Nightly', true), {
			enabled: true,
			notifySuccess: false,
			notifyFailure: true
		});
		assert.deepEqual(resolveWorkflowPrefs(undefined, 'Nightly', true, true), {
			enabled: true,
			notifySuccess: true,
			notifyFailure: true
		});
		assert.deepEqual(resolveWorkflowPrefs(undefined, 'Nightly', false, true), {
			enabled: true,
			notifySuccess: true,
			notifyFailure: false
		});
	});

	it('una preferenza salvata prevale sul fallback storico', () => {
		const project: GithubActionProjectPrefs = {
			enabled: true,
			companion: false,
			remote: false,
			workflows: {
				Nightly: { enabled: true, notifySuccess: false, notifyFailure: false }
			}
		};
		assert.deepEqual(resolveWorkflowPrefs(project, 'Nightly', true), {
			enabled: true,
			notifySuccess: false,
			notifyFailure: false
		});
	});

	it('sceglie l\'avviso solo per esiti conclusi e rispettando i tre interruttori', () => {
		const prefs = { enabled: true, notifySuccess: true, notifyFailure: true };
		assert.equal(actionNotificationKind(run({ status: 'in_progress', conclusion: null }), prefs), null);
		assert.equal(actionNotificationKind(run({ status: 'completed', conclusion: null }), prefs), null);
		assert.equal(actionNotificationKind(run({ conclusion: 'success' }), prefs), 'success');
		assert.equal(actionNotificationKind(run({ conclusion: 'failure' }), prefs), 'failure');
		assert.equal(actionNotificationKind(run({ conclusion: 'cancelled' }), prefs), null);
		assert.equal(actionNotificationKind(run({ conclusion: 'success' }), { ...prefs, notifySuccess: false }), null);
		assert.equal(actionNotificationKind(run({ conclusion: 'failure' }), { ...prefs, notifyFailure: false }), null);
		assert.equal(actionNotificationKind(run({ conclusion: 'failure' }), { ...prefs, enabled: false }), null);
	});

	it('sanifica dati malformati e parseSettings conserva il campo', () => {
		assert.deepEqual(sanitizeGithubActionProjects(null), {});
		assert.deepEqual(sanitizeGithubActionProjects({ '/p': 'rotto', '/q': { enabled: 'si' } }), {
			'/q': { enabled: true, companion: false, remote: false, workflows: {} }
		});
		const parsed = parseSettings({
			github: {
				notifyActionsFailure: false,
				actionsProjects: {
					'/p': {
						enabled: false,
						companion: true,
						remote: true,
						workflows: { Nightly: { enabled: true, notifySuccess: false, notifyFailure: 'x' } }
					}
				}
			}
		});
		assert.equal(parsed.github.notifyActionsFailure, false);
		assert.deepEqual(parsed.github.actionsProjects, {
			'/p': {
				enabled: false,
				companion: true,
				remote: true,
				workflows: { Nightly: { enabled: true, notifySuccess: false, notifyFailure: true } }
			}
		});
		assert.deepEqual(DEFAULT_SETTINGS.github.actionsProjects, {});
	});
});

describe('Transizioni e notifiche dei run', () => {
	it('la prima lettura è una base: i run già conclusi non notificano', () => {
		const tracker = new ActionRunTracker();
		const first = tracker.observe('p', [run({ id: 10, conclusion: 'failure' })]);
		assert.deepEqual(first, []);
	});

	it('notifica il passaggio a successo o errore una sola volta', () => {
		const tracker = new ActionRunTracker();
		tracker.observe('p', [run({ id: 10, status: 'in_progress', conclusion: null })]);
		const success = tracker.observe('p', [run({ id: 10, status: 'completed', conclusion: 'success' })]);
		assert.deepEqual(success.map((r) => r.id), [10]);
		const repeat = tracker.observe('p', [run({ id: 10, status: 'completed', conclusion: 'success' })]);
		assert.deepEqual(repeat, []);

		const failure = tracker.observe('p', [
			run({ id: 10, status: 'completed', conclusion: 'success' }),
			run({ id: 11, status: 'completed', conclusion: 'failure' })
		]);
		assert.deepEqual(failure.map((r) => r.id), [11]);
	});

	it('un run nuovo già concluso dopo la base notifica; uno in corso aspetta', () => {
		const tracker = new ActionRunTracker();
		tracker.observe('p', []);
		const pending = tracker.observe('p', [run({ id: 20, status: 'queued', conclusion: null })]);
		assert.deepEqual(pending, []);
		const done = tracker.observe('p', [run({ id: 20, status: 'completed', conclusion: 'failure' })]);
		assert.deepEqual(done.map((r) => r.id), [20]);
	});

	it('chiavi diverse sono indipendenti e reset riparte dalla base', () => {
		const tracker = new ActionRunTracker();
		tracker.observe('a', [run({ id: 1, status: 'queued', conclusion: null })]);
		tracker.observe('b', []);
		assert.deepEqual(
			tracker.observe('b', [run({ id: 2, status: 'completed', conclusion: 'success' })]).map((r) => r.id),
			[2]
		);
		tracker.reset('a');
		assert.deepEqual(tracker.observe('a', [run({ id: 1, status: 'completed', conclusion: 'success' })]), []);
	});
});

describe('Commit, job e workflow dai dati reali', () => {
	it('accorcia lo SHA e ricava il link al commit dal link del run', () => {
		assert.equal(actionCommitShort('a72f91c123456'), 'a72f91c');
		assert.equal(
			commitUrlForRun('https://github.com/owner/repo/actions/runs/77', 'a72f91c123456'),
			'https://github.com/owner/repo/commit/a72f91c123456'
		);
		assert.equal(isStudioRepoSlug('Bodyes26/OMP-Studio'), true);
		assert.equal(isStudioRepoSlug('altro/repo'), false);
		assert.equal(isStudioRepoSlug(null), false);
		assert.equal(commitUrlForRun('https://github.com/owner/repo/actions/runs/77', 'non-sha'), null);
		assert.equal(commitUrlForRun('file:///tmp/run', 'a72f91c'), null);
	});

	it('trova il job fallito e unisce i nomi dei workflow senza duplicati', () => {
		const jobs: GithubActionJob[] = [
			{ id: 1, name: 'macOS', status: 'completed', conclusion: 'success', url: '', steps: [] },
			{ id: 2, name: 'Windows', status: 'completed', conclusion: 'failure', url: '', steps: [] }
		];
		assert.equal(findFailedJobName(jobs), 'Windows');
		assert.equal(findFailedJobName(jobs.slice(0, 1)), null);

		const workflows: GithubActionWorkflow[] = [
			{
				id: 1,
				name: 'Nightly multipiattaforma',
				path: '.github/workflows/nightly.yml',
				state: 'active',
				repoSlug: 'owner/repo'
			}
		];
		assert.deepEqual(
			knownWorkflowNames(workflows, [
				run({ name: 'Nightly multipiattaforma' }),
				run({ name: 'Release stabile' })
			]),
			['Nightly multipiattaforma', 'Release stabile']
		);
	});
});
