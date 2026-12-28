import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { planRelease } from '../scripts/release-macos.mjs';

const ready = {
	tag: 'v2.1.0',
	commit: 'aaa',
	localTagCommit: 'aaa',
	remoteTagCommit: null,
	branch: 'main',
	containsRemoteMain: true
};

describe('Avvio della release stabile dal Mac (release-macos.mjs)', () => {
	it('invia il tag di una release nuova e riavvia il workflow di una gia\' inviata', () => {
		assert.equal(planRelease(ready), 'push');
		// Una riparazione parte dal commit del tag, anche fuori da main.
		assert.equal(
			planRelease({ ...ready, remoteTagCommit: 'aaa', branch: '', containsRemoteMain: false }),
			'dispatch'
		);
	});

	it('si ferma prima della build se il DMG non corrisponderebbe al tag pubblicato', () => {
		assert.throws(() => planRelease({ ...ready, localTagCommit: null }), /non esiste/);
		assert.throws(() => planRelease({ ...ready, localTagCommit: 'bbb' }), /punta a bbb/);
		assert.throws(() => planRelease({ ...ready, remoteTagCommit: 'bbb' }), /su GitHub punta a bbb/);
	});

	it('non invia un tag nuovo da un altro ramo o da un main arretrato', () => {
		assert.throws(() => planRelease({ ...ready, branch: 'prova' }), /parte da main/);
		assert.throws(() => planRelease({ ...ready, containsRemoteMain: false }), /allinea il ramo/);
	});
});
