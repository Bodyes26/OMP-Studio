import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	comparePlan,
	copyReachable,
	isDirtyRelative,
	sideFromServer,
	stateFromError,
	validateRelativePath,
	variantChoices,
	type CompareCopyInfo,
	type CompareServerSide
} from '../src/lib/compare/copyCompare.ts';

const copy = (over: Partial<CompareCopyInfo> = {}): CompareCopyInfo => ({
	projectId: 'p',
	machineId: 'local',
	name: 'Questo computer',
	local: true,
	online: true,
	projectPath: '/progetti/p',
	dirtyFiles: [],
	...over
});

const side = (server: CompareServerSide, branch: string | null = 'main', over: Partial<CompareCopyInfo> = {}) =>
	sideFromServer(copy(over), 'src/app.css', server, branch);

describe('R-MI-97 — percorso relativo autorizzato', () => {
	it('normalizza i separatori e rifiuta radici, traversal, drive e vuoti', () => {
		assert.equal(validateRelativePath('src/app.css'), 'src/app.css');
		assert.equal(validateRelativePath('src\\app.css'), 'src/app.css');
		assert.equal(validateRelativePath('./src/app.css'), 'src/app.css');
		for (const bad of ['', '.', '..', '../secret', 'src/../../secret', '/etc/passwd', 'C:/Windows/win.ini', 'src//app.css', 'src/\0app.css', 'src/a:b']) {
			assert.equal(validateRelativePath(bad), null, bad);
		}
	});

	it('riconosce i buffer non salvati noti senza leggere contenuti, anche con separatori o maiuscole diverse', () => {
		assert.equal(isDirtyRelative('src/App.css', ['src\\app.css']), true);
		assert.equal(isDirtyRelative('src/app.css', ['src/app.css', 'docs/a.md']), true);
		assert.equal(isDirtyRelative('src/app.css', ['src/other.css']), false);
		assert.equal(isDirtyRelative('src/app.css', []), false);
		assert.equal(isDirtyRelative('src/app.css', undefined), false);
	});
});

describe('R-MI-97 — esiti distinti e piano di confronto', () => {
	it('distingue file assente, accesso negato, binario, troppo grande ed errore di rete', () => {
		for (const state of ['missing', 'denied', 'binary', 'too_large', 'error'] as const) {
			const result = side({ state });
			assert.equal(result.state, state);
			assert.equal(result.content, null);
			assert.equal(comparePlan(side({ state: 'ok', content: 'a' }), result).canCompare, false, state);
		}
		assert.equal(stateFromError('permission_denied:files').state, 'denied');
		assert.equal(stateFromError(new Error('The path leaves the project folder')).state, 'error');
		assert.equal(stateFromError(new Error('machine_unreachable')).state, 'error');
		assert.equal(copyReachable(copy({ local: false, online: false, machineId: 'mac' })), false);
		assert.equal(copyReachable(copy({ local: false, online: true, machineId: 'mac' })), true);
	});

	it('con stessa copia e stesso ramo basta la conferma, senza scelte esplicite', () => {
		const left = side({ state: 'ok', resolved: 'src/app.css', content: 'a', size: 1 });
		const right = sideFromServer(copy({ local: false, machineId: 'mac', name: 'Mac', online: true }), 'src/app.css', { state: 'ok', resolved: 'src/app.css', content: 'b', size: 1 }, 'main');
		const plan = comparePlan(left, right);
		assert.equal(plan.canCompare, true);
		assert.equal(plan.requiresBranchAck, false);
		assert.equal(plan.requiresVariantChoice, false);
		assert.equal(plan.blocked, false);
	});

	it('rami diversi richiedono una conferma esplicita e non vengono dedotti uguali', () => {
		const left = side({ state: 'ok', resolved: 'src/app.css', content: 'a' }, 'main');
		const right = side({ state: 'ok', resolved: 'src/app.css', content: 'b' }, 'feature');
		const plan = comparePlan(left, right);
		assert.equal(plan.branchDiffers, true);
		assert.equal(plan.requiresBranchAck, true);
		assert.equal(plan.canCompare, false);
		assert.equal(comparePlan(left, right, true).canCompare, true);

		const unknown = side({ state: 'ok', resolved: 'src/app.css', content: 'b' }, null);
		const unknownPlan = comparePlan(left, unknown);
		assert.equal(unknownPlan.branchUnknown, true);
		assert.equal(unknownPlan.requiresBranchAck, true);
		assert.equal(unknownPlan.canCompare, false);
		assert.equal(comparePlan(left, unknown, true).canCompare, true);
	});

	it('una maiuscola diversa o un nome ambiguo restano una scelta esplicita', () => {
		const left = side({ state: 'ok', resolved: 'src/app.css', content: 'a' });
		const caseSide = side({ state: 'case', resolved: 'src/App.css', variants: ['src/App.css'] });
		assert.equal(caseSide.state, 'case');
		assert.equal(caseSide.content, null);
		assert.deepEqual(variantChoices(caseSide), ['src/App.css']);
		const casePlan = comparePlan(left, caseSide);
		assert.equal(casePlan.requiresVariantChoice, true);
		assert.equal(casePlan.canCompare, false);
		// La scelta esplicita del percorso esatto lo rende leggibile.
		const chosen = sideFromServer(copy(), 'src/App.css', { state: 'ok', resolved: 'src/App.css', content: 'b', size: 1 }, 'main');
		assert.equal(comparePlan(left, chosen).canCompare, true);

		const ambiguous = side({ state: 'ambiguous', variants: ['src/App.css', 'src/app.css'] });
		assert.equal(ambiguous.resolved, null);
		assert.deepEqual(variantChoices(ambiguous), ['src/App.css', 'src/app.css']);
		assert.equal(comparePlan(left, ambiguous).requiresVariantChoice, true);
	});

	it('marca le modifiche non salvate della parte scelta e tiene il contenuto su disco', () => {
		const dirty = side({ state: 'ok', resolved: 'src/app.css', content: 'nuovo', size: 5 }, 'main', {
			dirtyFiles: ['src\\APP.css']
		});
		assert.equal(dirty.dirty, true);
		assert.equal(dirty.content, 'nuovo');
		const clean = side({ state: 'ok', resolved: 'src/app.css', content: 'nuovo', size: 5 }, 'main', {
			dirtyFiles: ['src/other.css']
		});
		assert.equal(clean.dirty, false);
	});
});
