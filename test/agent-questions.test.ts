import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildPromptAnswer, parseReplies, questionFields, type QuestionSource } from '../src/lib/agentAccess/questions.ts';
import { quotaProviders } from '../src/lib/agentAccess/quota.ts';
import type { AskFormRequest } from '../src/lib/agent/askForm.ts';

const spans = (text: string) => [{ text }];
const form: QuestionSource = {
	method: 'form', title: 'Plan', options: [],
	form: {
		version: 1, toolCallId: 't', title: 'Plan', html: '', defaults: {}, recommended: { scope: 'all' },
		form: {
			sections: [{ title: spans('Scope'), blocks: [{ kind: 'text', spans: spans('Read this first'), heading: false }] }],
			fields: [
				{ kind: 'choice', name: 'scope', multi: false, select: false, other: true, label: spans('Scope?'), required: true,
					options: [{ value: 'min', label: spans('Minimum'), checked: false, disabled: false }, { value: 'all', label: spans('All'), checked: false, disabled: false }] },
				{ kind: 'choice', name: 'drop', multi: true, select: false, other: false, label: spans('Drop?'), required: false,
					options: [{ value: 'a', label: spans('A'), checked: false, disabled: false }, { value: 'b', label: spans('B'), checked: false, disabled: false }] },
				{ kind: 'text', name: 'note', type: 'text', multiline: true, label: spans('Note'), value: '', placeholder: '', required: false, rows: 2 }
			],
			cards: [{ name: 'idea', blocks: [{ kind: 'text', spans: spans('Ship it?'), heading: false }], yes: 'Yes', no: 'No' }],
			hidden: [], questions: { scope: 'Which scope?' }
		}
	} as unknown as AskFormRequest
};

describe('domande per i client esterni', () => {
	it('un modulo torna con le risposte date, il testo libero e le carte', () => {
		const answer = buildPromptAnswer(form, parseReplies([
			{ id: 'scope', text: 'only the header' }, { id: 'drop', selected: ['a', 'b'] }, { id: 'idea', selected: ['no'] }
		]), false);
		assert.ok('submission' in answer && answer.submission);
		assert.deepEqual({ ...answer.submission.data }, { scope: 'only the header', drop: ['a', 'b'], note: '', idea: false });
		assert.equal(answer.submission.action, 'submit');
	});

	it('il consiglio si vede ma non risponde da solo', () => {
		const scope = questionFields(form)[0];
		assert.equal(scope.question, 'Which scope?');
		assert.equal(scope.options?.find((option) => option.recommended)?.value, 'all');
		assert.throws(() => buildPromptAnswer(form, [], false), /needs an answer/);
	});

	it('«decidi tu» delega solo se chiesto e senza altre risposte', () => {
		const answer = buildPromptAnswer(form, [], true);
		assert.ok('submission' in answer && answer.submission?.action === 'delegate');
		assert.throws(() => buildPromptAnswer(form, parseReplies([{ id: 'scope', selected: ['all'] }]), true), /not both/);
		assert.throws(() => buildPromptAnswer({ method: 'confirm', title: 'Delete?', options: [] }, [], true), /cannot be left/);
	});

	it('conferma e questionario usano la forma nativa', () => {
		assert.deepEqual(buildPromptAnswer({ method: 'confirm', title: 'Go?', options: [] }, parseReplies([{ id: 'answer', selected: ['no'] }]), false), { action: 'confirm', confirmed: false });
		const wizard: QuestionSource = { method: 'ask', title: '', options: [], questions: [{ id: 'q', question: 'Pick', options: [{ label: 'A (Recommended)' }, { label: 'B' }] }] };
		assert.deepEqual(buildPromptAnswer(wizard, parseReplies([{ id: 'q', selected: ['A (Recommended)'] }]), false), {
			action: 'wizard', answers: [{ id: 'q', selectedOptions: ['A (Recommended)'] }]
		});
		assert.throws(() => buildPromptAnswer(wizard, parseReplies([{ id: 'q', selected: ['B'], text: 'also this' }]), false), /one answer/);
	});
});

describe('quote per i client esterni', () => {
	it('fra due account vale quello con piu\' quota, senza dati personali', () => {
		const limit = (fraction: number) => ({ id: 'x:5h', label: '5h', amount: { remainingFraction: fraction }, window: { label: '5h', resetsAt: 7 } });
		const providers = quotaProviders([
			{ provider: 'anthropic', limits: [limit(0)], metadata: { email: 'me@example.com' } },
			{ provider: 'anthropic', limits: [limit(0.1)], metadata: { email: 'two@example.com' } }
		]);
		assert.deepEqual(providers, [{ provider: 'anthropic', state: 'low', remainingPercent: 10, windows: [{ label: '5h', remainingPercent: 10, resetsAt: 7 }] }]);
	});
});
