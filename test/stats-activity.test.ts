/** Vista «Un anno» di Statistiche: serie di giorni, intensita' e serie per provider. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dailyActions, dayKey, heatLevels, lastDays, providerSeries, streaks } from '../src/lib/stats/activity.ts';

describe('attivita di un anno', () => {
	it('i giorni sono consecutivi anche a cavallo di Capodanno', () => {
		assert.deepEqual(lastDays(new Date(2027, 0, 1, 0, 30).getTime(), 3), ['2026-12-30', '2026-12-31', '2027-01-01']);
	});

	it('oggi ancora vuoto non spezza la serie attuale', () => {
		assert.deepEqual(streaks([1, 1, 1, 0, 1, 1, 0]), { current: 2, longest: 3 });
		assert.deepEqual(streaks([1, 0, 0]), { current: 0, longest: 1 });
		assert.deepEqual(streaks([]), { current: 0, longest: 0 });
	});

	it('i giorni senza attivita restano a zero e il massimo al livello pieno', () => {
		assert.deepEqual(heatLevels([0, 0]), [0, 0]);
		const levels = heatLevels([0, 1, 2, 3, 100]);
		assert.equal(levels[0], 0);
		assert.equal(levels[4], 4);
		assert.ok(levels[1] >= 1);
	});

	it('un messaggio con piu rami aperti conta una volta sola', () => {
		const row = { day: '2027-01-01', source: 'main', detail: '', project: 'a', count: 2 };
		const days = dailyActions([{ enabled: true, firstDay: '2027-01-01', rows: [
			{ ...row, feature: 'chat_message' },
			{ ...row, feature: 'branch_parallel' }
		] }]);
		assert.equal(days.get('2027-01-01'), 2);
	});

	it('le serie per provider ignorano le ore fuori dalle colonne e ordinano per totale', () => {
		const noon = new Date(2027, 0, 1, 12).getTime();
		const series = providerSeries(
			[
				{ start: noon, provider: 'a', requests: 1, tokens: 10, cost: 1 },
				{ start: noon, provider: 'b', requests: 1, tokens: 30, cost: 0 },
				{ start: noon - 86_400_000 * 5, provider: 'a', requests: 1, tokens: 999, cost: 9 }
			],
			['2027-01-01'],
			dayKey,
			'tokens'
		);
		assert.deepEqual(series.map((entry) => [entry.provider, entry.total]), [['b', 30], ['a', 10]]);
	});
});
