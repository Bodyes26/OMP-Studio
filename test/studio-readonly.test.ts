import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createReadonlyHook } from '../extensions/studio-readonly.ts';

const root = tmpdir();
const hook = createReadonlyHook([root]);
const blocked = (toolName: string, path: string) =>
	hook({ toolName, input: { path } } as Parameters<typeof hook>[0])?.block === true;

describe('studio-readonly: file sensibili', () => {
	it('un selettore di omp non aggira il blocco', () => {
		for (const path of ['.env', '.env:raw', '.env:-5', '.env:5-', '.env:1-2,4-5', 'x.pem:raw', 'web.config', 'C#/.env', 'C#/.env:raw']) {
			assert.equal(blocked('read', join(root, path)), true, path);
		}
		assert.equal(blocked('grep', `${join(root, '.env')};${root}`), true);
	});

	it('i file normali dentro la radice si leggono, quelli fuori no', () => {
		assert.equal(blocked('read', join(root, 'C#', 'Program.cs:1-20')), false);
		assert.equal(blocked('read', join(root, 'a.ts:raw')), false);
		assert.equal(blocked('read', `${join(root, 'C#')}/../../fuori.txt`), true);
	});
});
