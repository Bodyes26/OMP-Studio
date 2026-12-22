import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	configuredRoleAssignment,
	findEffectiveModelPreset,
	modelRoleStorageOf,
	startupModelPreset,
	startupRoleAssignment,
	type ModelConfigDto
} from '../src/lib/stores/modelSettingsHelpers.ts';

function config(overrides: Partial<ModelConfigDto> = {}): ModelConfigDto {
	return {
		modelRoles: {},
		cycleOrder: [],
		disabledProviders: [],
		fallbackChains: {},
		...overrides
	};
}

describe('ModelSettings: precedenza e origine dei ruoli', () => {
	it('un override di progetto vince sul globale; un null di progetto eredita il globale', () => {
		const cfg = config({
			modelRoles: { default: 'global/default', smol: 'global/smol' },
			projectModelRoles: { default: 'project/default', smol: null, plan: 'project/plan' }
		});

		assert.deepEqual(configuredRoleAssignment(cfg, 'default'), {
			selector: 'project/default',
			origin: 'project',
			inherited: false
		});
		assert.deepEqual(configuredRoleAssignment(cfg, 'smol'), {
			selector: 'global/smol',
			origin: 'global',
			inherited: false
		});
		assert.deepEqual(configuredRoleAssignment(cfg, 'plan'), {
			selector: 'project/plan',
			origin: 'project',
			inherited: false
		});
		assert.deepEqual(configuredRoleAssignment(cfg, 'missing'), {
			selector: '',
			origin: 'none',
			inherited: false
		});
	});

	it('legge modelRoleStorage con predefinito globale e ignora valori sconosciuti', () => {
		assert.equal(modelRoleStorageOf(null), 'global');
		assert.equal(modelRoleStorageOf({}), 'global');
		assert.equal(modelRoleStorageOf({ modelRoleStorage: 'bogus' as never }), 'global');
		assert.equal(modelRoleStorageOf({ modelRoleStorage: 'project' }), 'project');
		assert.equal(modelRoleStorageOf({ modelRoleStorage: 'session' }), 'session');
	});

	it('il preset di progetto con lo stesso nome vince intero su quello globale', () => {
		const cfg = config({
			modelPresets: {
				review: { modelRoles: { default: 'global/default', smol: 'global/smol' } }
			},
			projectModelPresets: {
				review: { modelRoles: { default: 'project/default' } }
			}
		});
		const preset = findEffectiveModelPreset(cfg, 'review');
		assert.equal(preset?.origin, 'project');
		assert.equal(preset?.preset.modelRoles.default, 'project/default');
		// La voce di progetto non si fonde con la globale: smol sparisce dal preset.
		assert.equal(Object.hasOwn(preset!.preset.modelRoles, 'smol'), false);
	});

	it('modelPreset di avvio vale solo mentre il preset esiste', () => {
		const cfg = config({
			modelPreset: 'review',
			modelPresets: { review: { modelRoles: { default: 'preset/default' } } }
		});
		assert.equal(startupModelPreset(cfg)?.name, 'review');

		const missing = config({ modelPreset: 'gone', modelPresets: {} });
		assert.equal(startupModelPreset(missing), null);
		assert.deepEqual(startupRoleAssignment(missing, 'default'), {
			selector: '',
			origin: 'none',
			inherited: false
		});
	});

	it('il preset di avvio decide i ruoli che nomina e azzera quelli a null', () => {
		const cfg = config({
			modelPreset: 'review',
			modelRoles: { default: 'global/default', smol: 'global/smol', slow: 'global/slow' },
			projectModelRoles: { default: 'project/default' },
			modelPresets: {
				review: {
					modelRoles: { default: 'preset/default', smol: null }
				}
			}
		});
		assert.deepEqual(startupRoleAssignment(cfg, 'default'), {
			selector: 'preset/default',
			origin: 'preset',
			presetName: 'review',
			inherited: false
		});
		assert.deepEqual(startupRoleAssignment(cfg, 'smol'), {
			selector: '',
			origin: 'preset',
			presetName: 'review',
			inherited: false,
			clearedByPreset: true
		});
		// Un ruolo che il preset non nomina resta ereditato dallo strato configurato.
		assert.deepEqual(startupRoleAssignment(cfg, 'slow'), {
			selector: 'global/slow',
			origin: 'global',
			inherited: true
		});
		assert.deepEqual(startupRoleAssignment(cfg, 'default').selector, 'preset/default');
	});

	it('senza preset di avvio il ruolo viene dallo strato configurato', () => {
		const cfg = config({
			modelRoles: { default: 'global/default' },
			projectModelRoles: { default: 'project/default' }
		});
		assert.deepEqual(startupRoleAssignment(cfg, 'default'), {
			selector: 'project/default',
			origin: 'project',
			inherited: false
		});
	});
});
