import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatVersion } from '../src/lib/utils/version.ts';
import {
	compareNightlyVersions,
	getNightlyVersion,
	nextNightlyNumber,
	nightlyPublishConflict,
	normalizeBuildId,
	publishedNightlyManifest,
	publishedNightlyVersion
} from '../scripts/nightly-version.mjs';

describe('Formattazione versioni Studio (formatVersion)', () => {
	it('formatta versioni stabili standard', () => {
		assert.equal(formatVersion('1.2.1'), '1.2.1');
		assert.equal(formatVersion('v1.2.1'), '1.2.1');
		assert.equal(formatVersion('1.2.1', { prefix: true }), 'v1.2.1');
	});

	it('abbrevia il build ID per nightly con timestamp lunghi', () => {
		// Timestamp in millisecondi a 13 cifre
		assert.equal(
			formatVersion('0.1.1-nightly.1787753960479'),
			'0.1.1-nightly.960479'
		);
		assert.equal(
			formatVersion('0.1.1-nightly.1787753960479', { prefix: true }),
			'v0.1.1-nightly.960479'
		);

		// Timestamp in secondi a 10 cifre
		assert.equal(
			formatVersion('0.1.1-nightly.1740838123'),
			'0.1.1-nightly.838123'
		);
	});

	it('mostra il numero progressivo della Nightly come quarta cifra (AGG-009)', () => {
		assert.equal(formatVersion('1.12.0-nightly.5'), '1.12.0.5');
		assert.equal(formatVersion('1.12.0-nightly.12', { prefix: true, compact: true }), 'v1.12.0.12');
	});

	it('supporta modalita compatta per chip e pulsanti compatti', () => {
		assert.equal(
			formatVersion('0.1.1-nightly.1787753960479', { compact: true }),
			'0.1.1-nightly'
		);
		assert.equal(
			formatVersion('0.1.1-nightly.1787753960479', { prefix: true, compact: true }),
			'v0.1.1-nightly'
		);
		assert.equal(
			formatVersion('1.2.1', { prefix: true, compact: true }),
			'v1.2.1'
		);
	});

	it('gestisce valori nulli, vuoti o non validi in modo sicuro', () => {
		assert.equal(formatVersion(null), '');
		assert.equal(formatVersion(undefined), '');
		assert.equal(formatVersion(''), '');
		assert.equal(formatVersion('   '), '');
	});
});

describe('Normalizzazione e monotonicita build-id (normalizeBuildId)', () => {
	it('normalizza date ISO e timestamp github.run_started_at in millisecondi', () => {
		const iso = '2026-09-01T12:00:00.000Z';
		const expectedMs = Date.parse(iso);
		assert.equal(normalizeBuildId(iso), expectedMs);
	});

	it('converte timestamp in secondi (10 cifre) in millisecondi per preservare la monotonicita', () => {
		const seconds = 1740838123;
		const normalized = normalizeBuildId(seconds);
		assert.equal(normalized, 1740838123000);
		// Verifica che sia numericamente superiore a qualsiasi vecchio ID a 10 cifre
		assert.ok(normalized > seconds);
	});

	it('preserva timestamp gia espressi in millisecondi (13 cifre)', () => {
		const ms = 1787753960479;
		assert.equal(normalizeBuildId(ms), ms);
	});

	it('preserva ID sequenziali brevi personalizzati', () => {
		assert.equal(normalizeBuildId(12345), 12345);
		assert.equal(normalizeBuildId('743'), 743);
	});

	it('genera timestamp corrente in millisecondi se non fornito', () => {
		// La forma conta: un intero positivo in millisecondi. Confrontarlo con
		// `Date.now()` renderebbe il test sensibile all'orologio senza
		// verificare niente di piu' (la produzione non puo' iniettare il suo).
		const id = normalizeBuildId();
		assert.ok(typeof id === 'number');
		assert.ok(Number.isInteger(id) && id > 0);
		assert.ok(String(id).length >= 13, 'un build-id di default deve stare in millisecondi');
	});

	it('rifiuta valori non validi, nulli, zero o negativi', () => {
		assert.throws(() => normalizeBuildId('invalid-date'));
		assert.throws(() => normalizeBuildId('0'));
		assert.throws(() => normalizeBuildId('-100'));
		assert.throws(() => normalizeBuildId('12.34'));
	});
});

describe('Generazione versione nightly (getNightlyVersion)', () => {
	it('genera una versione SemVer valida con prerelease nightly', () => {
		const v = getNightlyVersion(12345);
		assert.match(v, /^\d+\.\d+\.\d+-nightly\.12345$/);
	});

	it('usa timestamp in millisecondi come fallback predefinito monotono', () => {
		const v = getNightlyVersion();
		const match = v.match(/^\d+\.\d+\.\d+-nightly\.(\d+)$/);
		assert.ok(match, 'deve corrispondere al pattern nightly');
		const id = match[1];
		assert.ok(id.length >= 13, `id deve essere in millisecondi (13 cifre): ${id}`);
	});

	it('la numerazione prosegue sulla stessa base e riparte da 1 sulla successiva', () => {
		const current = getNightlyVersion(5);
		assert.equal(nextNightlyNumber(current), 6);
		assert.equal(nextNightlyNumber(null), 1);
		// Ultima Nightly col vecchio schema: base diversa, data in millisecondi.
		assert.equal(nextNightlyNumber('1.11.1-nightly.1797981112170'), 1);
	});

	it('le Nightly contano sopra l ultima stabile, anche dopo una patch (AGG-011)', () => {
		assert.equal(formatVersion(getNightlyVersion(7, '2.0.0')), '2.0.0.7');
		assert.equal(formatVersion(getNightlyVersion(1, '2.0.1')), '2.0.1.1');
		assert.equal(formatVersion(getNightlyVersion(2, '2.1.0')), '2.1.0.2');
		assert.equal(nextNightlyNumber('2.0.1-nightly.9', '2.0.1'), 1);
		assert.equal(nextNightlyNumber('2.0.1-nightly.9', '2.1.0'), 1);
	});

	it('la 2.1.0.3 fa da ponte verso la 2.0.0.4 (AGG-011)', () => {
		const chain = ['2.1.0-nightly.2'];
		for (let step = 0; step < 3; step++) {
			chain.push(getNightlyVersion(nextNightlyNumber(chain.at(-1)!, '2.0.0'), '2.0.0'));
		}
		assert.deepEqual(chain, ['2.1.0-nightly.2', '2.1.0-nightly.3', '2.0.1-nightly.4', '2.0.1-nightly.5']);
		for (let index = 1; index < chain.length; index++) {
			assert.equal(compareNightlyVersions(chain[index], chain[index - 1]), 1);
		}
	});

	it('legge la Nightly pubblicata dal manifest; solo un 404 vale come «nessuna»', () => {
		const replies = ['42\n', '7\n', '{"version":"1.12.0-nightly.4"}'];
		assert.equal(publishedNightlyVersion(() => replies.shift()!), '1.12.0-nightly.4');
		const fail = (stderr: string) => () => {
			throw Object.assign(new Error('gh'), { stderr });
		};
		assert.equal(publishedNightlyVersion(fail('gh: Not Found (HTTP 404)')), null);
		assert.throws(() => publishedNightlyVersion(fail('could not connect to api.github.com')));
	});

	it('legge versione e commit del manifest pubblicato per id', () => {
		const replies = ['42\n', '7\n', '{"version":"1.12.0-nightly.4","commit":"abc123"}'];
		assert.deepEqual(publishedNightlyManifest(() => replies.shift()!), {
			version: '1.12.0-nightly.4',
			commit: 'abc123'
		});
	});

	it('rifiuta build-id non numerici o non positivi', () => {
		assert.throws(() => getNightlyVersion('invalid'));
		assert.throws(() => getNightlyVersion('0'));
		assert.throws(() => getNightlyVersion('-5'));
	});
});

describe('Pubblicazione Nightly: numero e commit ricontrollati (NLC-009)', () => {
	const commit = 'c'.repeat(40);
	const other = 'd'.repeat(40);
	const base = {
		expectedVersion: '1.12.0-nightly.5',
		expectedCommit: commit,
		initialPublished: { version: '1.12.0-nightly.4', commit: other },
		published: { version: '1.12.0-nightly.4', commit: other },
		tagCommit: other,
		tagIsAncestor: true
	};

	it('lascia pubblicare quando nulla e cambiato e il tag e indietro', () => {
		assert.equal(nightlyPublishConflict(base), null);
	});

	it('si ferma se qualcuno ha pubblicato durante la build', () => {
		const conflict = nightlyPublishConflict({
			...base,
			published: { version: '1.12.0-nightly.5', commit: commit }
		});
		assert.match(conflict ?? '', /cambiata durante la build/);
	});

	it('accetta il completamento della stessa versione sullo stesso commit', () => {
		const published = { version: '1.12.0-nightly.4', commit: other };
		assert.equal(nightlyPublishConflict({
			...base,
			expectedVersion: '1.12.0-nightly.4',
			expectedCommit: other,
			initialPublished: published,
			published
		}), null);
	});

	it('rifiuta la stessa versione su un altro commit e una pubblicazione piu recente', () => {
		const sameNumber = nightlyPublishConflict({
			...base,
			expectedVersion: '1.12.0-nightly.4',
			expectedCommit: commit,
			tagIsAncestor: false
		});
		assert.match(sameNumber ?? '', /gia' pubblicata sul commit/);

		const newer = nightlyPublishConflict({
			...base,
			initialPublished: { version: '1.12.0-nightly.6', commit: other },
			published: { version: '1.12.0-nightly.6', commit: other }
		});
		assert.match(newer ?? '', /piu' nuova/);
	});

	it('non sposta il tag nightly all indietro', () => {
		const conflict = nightlyPublishConflict({
			...base,
			tagCommit: 'e'.repeat(40),
			tagIsAncestor: false
		});
		assert.match(conflict ?? '', /non si sposta all'indietro/);
	});
});
