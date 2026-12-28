/**
 * Impostazioni e consumi dell'assistente del composer (CMP-008/051/054/056/057):
 * precedenza progetto/globale con eredita' dinamica, funzioni separate senza
 * modello, ripieghi in modalita' avanzata e conteggi reali senza duplicati.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	assistantFeatureActive,
	assistantSettings,
	assistantStatsTotal,
	DEFAULT_ASSISTANT_CONFIG,
	emptyAssistantStats,
	parseAssistantState,
	recordAssistantUsage,
	resolveEffectiveAssistant
} from '../src/lib/stores/composerAssistant.svelte.ts';

describe('Assistente composer: eredita e precedenza', () => {
	it('personalizzare prima di scegliere il modello conserva le preferenze senza attivarle in anticipo', () => {
		const id = 'assistant-no-model';
		try {
			assistantSettings.patchGlobal({ mode: 'shared', sharedModel: '', classify: true, rewrite: 'complex' });
			assistantSettings.customizeProject(id);
			assert.equal(assistantFeatureActive(assistantSettings.forProject(id)), false);
			assistantSettings.patchGlobal({ sharedModel: 'openai/gpt', classify: false, rewrite: 'off' });
			assert.equal(assistantSettings.forProject(id).classify, true);
			assert.equal(assistantSettings.forProject(id).rewrite, 'complex');
		} finally {
			assistantSettings.clearProjectOverride(id);
			assistantSettings.resetGlobal();
		}
	});

	it('senza modello utilizzabile non parte nessuna funzione remota', () => {
		const effective = resolveEffectiveAssistant({
			...DEFAULT_ASSISTANT_CONFIG,
			classify: true,
			rewrite: 'always'
		});
		assert.equal(effective.classify, false);
		assert.equal(effective.rewrite, 'off');
		assert.equal(effective.classifier, '');
		assert.equal(effective.rewriter, '');
		assert.equal(assistantFeatureActive(effective), false);
	});

	it('in modalita avanzata classificatore e riscrittore restano indipendenti', () => {
		const config = {
			...DEFAULT_ASSISTANT_CONFIG,
			mode: 'advanced' as const,
			classify: true,
			rewrite: 'manual' as const,
			classifierModel: 'anthropic/haiku:low',
			classifierFallback: 'openai/mini:off',
			rewriterModel: '',
			rewriterFallback: ''
		};
		const effective = resolveEffectiveAssistant(config);
		assert.equal(effective.classify, true);
		assert.equal(effective.classifier, 'anthropic/haiku:low');
		assert.equal(effective.classifierFallback, 'openai/mini:off');
		// Un solo modello decisionale non riceve richieste di riscrittura.
		assert.equal(effective.rewrite, 'off');
		assert.equal(effective.rewriter, '');
		assert.equal(effective.rewriterFallback, '');
	});

	it('il progetto sovrascrive solo i campi scelti e segue il globale per gli altri', () => {
		const global = {
			...DEFAULT_ASSISTANT_CONFIG,
			classify: true,
			rewrite: 'complex' as const,
			level: 'B' as const,
			sharedModel: 'openai/gpt:medium',
			sharedFallback: 'openai/mini'
		};
		const project = resolveEffectiveAssistant(global, { rewrite: 'always', level: 'A' });
		assert.equal(project.classify, true);
		assert.equal(project.rewrite, 'always');
		assert.equal(project.level, 'A');
		assert.equal(project.classifier, 'openai/gpt:medium');
		assert.equal(project.rewriter, 'openai/gpt:medium');
		assert.equal(project.rewriterFallback, 'openai/mini');

		// Eredita' dinamica: cambiando il globale il progetto senza override segue.
		const nextGlobal = { ...global, level: 'C' as const, rewrite: 'manual' as const };
		const inherited = resolveEffectiveAssistant(nextGlobal, { rewrite: 'always' });
		assert.equal(inherited.level, 'C');
		assert.equal(inherited.rewrite, 'always');
	});

	it('parseAssistantState scarta valori non validi e conserva il resto', () => {
		const parsed = parseAssistantState({
			config: {
				classify: true,
				rewrite: 'boh',
				level: 'D',
				mode: 'advanced',
				sharedModel: ' openai/gpt ',
				rewriterFallback: 'openai/mini'
			},
			projects: {
				p1: { classify: false, rewrite: 'always', level: 'A' },
				p2: { rewrite: 'non-valido' }
			},
			warningAcknowledged: true
		});
		assert.equal(parsed.config.classify, true);
		assert.equal(parsed.config.rewrite, 'manual');
		assert.equal(parsed.config.level, 'B');
		assert.equal(parsed.config.mode, 'advanced');
		assert.equal(parsed.config.sharedModel, 'openai/gpt');
		assert.deepEqual(parsed.projects.p1, { classify: false, rewrite: 'always', level: 'A' });
		assert.equal(parsed.projects.p2, undefined);
		assert.equal(parsed.warningAcknowledged, true);
	});
});

describe('Preparazione task (CMP-083)', () => {
	it('i progetti gia personalizzati caricano il nuovo opt-in senza cambiare la riscrittura', () => {
		const { config, projects } = parseAssistantState({
			version: 1,
			config: { mode: 'advanced', rewriterModel: 'provider/rewrite', rewriterFallback: 'provider/fallback' },
			projects: { existing: { rewrite: 'always' } }
		});
		const effective = resolveEffectiveAssistant(config, projects.existing);
		assert.equal(effective.rewrite, 'always');
		assert.equal(effective.rewriter, 'provider/rewrite');
		assert.equal(effective.rewriterFallback, 'provider/fallback');
		assert.deepEqual(effective.preparation, {
			mode: 'off', level: 'B', model: '', files: false, history: false,
			timeoutSeconds: 60, maxContextChars: 20000
		});
	});

	it('limita i valori persistiti e conserva gli override espliciti vuoti o falsi', () => {
		const { config, projects } = parseAssistantState({
			config: { preparation: { mode: 'auto', model: ' provider/free ', history: true, maxContextChars: 100000 } },
			projects: {
				local: { preparation: { mode: 'manual', history: false, model: '', timeoutSeconds: 0, level: 'D' } },
				invalid: { preparation: { history: 'true', timeoutSeconds: Number.NaN } }
			}
		});
		assert.equal(projects.invalid, undefined);
		assert.deepEqual(resolveEffectiveAssistant(config, projects.local).preparation, {
			mode: 'manual', level: 'B', model: '', files: false, history: false,
			timeoutSeconds: 1, maxContextChars: 40000
		});
		assert.equal(resolveEffectiveAssistant(config).preparation.model, 'provider/free');
	});

	it('personalizzare fissa le fonti consentite e tornare al globale le aggiorna', () => {
		const id = 'task-preparation-local';
		try {
			assistantSettings.patchPreparation({ mode: 'manual', files: true });
			assistantSettings.customizeProject(id);
			assistantSettings.patchPreparation({ mode: 'off', history: true }, id);
			assistantSettings.patchPreparation({ mode: 'auto', files: false });
			const local = assistantSettings.forProject(id).preparation;
			assert.equal(local.mode, 'off');
			assert.equal(local.history, true);
			assert.equal(local.files, true);
			assistantSettings.clearProjectOverride(id);
			const inherited = assistantSettings.forProject(id).preparation;
			assert.equal(inherited.mode, 'auto');
			assert.equal(inherited.history, false);
			assert.equal(inherited.files, false);
		} finally {
			assistantSettings.resetGlobal();
		}
	});
});

describe('Assistente composer: statistiche reali e invito iniziale', () => {
	it('registra richieste e token separati per tipo senza doppi conteggi', () => {
		let stats = emptyAssistantStats();
		stats = recordAssistantUsage(stats, 'classify', 'openai/mini', 120, 15, 1000);
		stats = recordAssistantUsage(stats, 'rewrite', 'openai/gpt:medium', 300, 80, 2000);
		stats = recordAssistantUsage(stats, 'rewrite', 'openai/gpt:medium', 50, 20, 3000);

		assert.deepEqual(stats.classify, {
			requests: 1,
			inputTokens: 120,
			outputTokens: 15,
			lastAt: 1000
		});
		assert.deepEqual(stats.rewrite, {
			requests: 2,
			inputTokens: 350,
			outputTokens: 100,
			lastAt: 3000
		});
		const total = assistantStatsTotal(stats);
		assert.deepEqual(total, {
			requests: 3,
			inputTokens: 470,
			outputTokens: 115,
			lastAt: 3000
		});
		assert.equal(stats.models['rewrite\0openai/gpt:medium']?.requests, 2);
		assert.equal(stats.models['classify\0openai/mini']?.inputTokens, 120);
	});

	it('offre la scelta alla prima apertura solo con almeno una funzione attiva', () => {
		assistantSettings.resetGlobal();
		// Nessun modello: entrambe le funzioni di fatto spente, nessun invito.
		assert.equal(assistantSettings.shouldOfferInheritance('progetto-a'), false);

		assistantSettings.patchGlobal({ rewrite: 'off', classify: false, sharedModel: 'openai/gpt' });
		assert.equal(assistantSettings.shouldOfferInheritance('progetto-a'), false);

		assistantSettings.patchGlobal({ classify: true });
		assert.equal(assistantSettings.shouldOfferInheritance('progetto-a'), true);
		assistantSettings.markPrompted('progetto-a');
		assert.equal(assistantSettings.shouldOfferInheritance('progetto-a'), false);

		// Personalizzare fissa i valori; ripristinare l'eredita' li rimuove.
		assistantSettings.customizeProject('progetto-b');
		assert.equal(assistantSettings.hasProjectOverride('progetto-b'), true);
		assistantSettings.patchGlobal({ level: 'C' });
		assert.equal(assistantSettings.forProject('progetto-b').level, 'B');
		assistantSettings.clearProjectOverride('progetto-b');
		assert.equal(assistantSettings.forProject('progetto-b').level, 'C');
		assistantSettings.resetGlobal();
	});
});
