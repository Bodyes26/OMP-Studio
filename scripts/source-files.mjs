// Inventario e hash dei file del progetto per cache e pianificazione dei
// controlli. Una chiamata Git sola per tutti gli input: tracciati, untracked
// non ignorati e cancellati (che restano in --cached con il marcatore).

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function sha256(value) {
	return createHash('sha256').update(value).digest('hex');
}

/** File tracciati e untracked non ignorati, in percorsi relativi POSIX ordinati. */
export function listRepoFiles(root) {
	const result = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 16 * 1024 * 1024,
		windowsHide: true
	});
	if (result.error || result.status !== 0) throw new Error('Inventario sorgenti non disponibile');
	return [...new Set(result.stdout.split('\0').filter(Boolean))].sort();
}

/** Hash del contenuto corrente, o `<deleted>` per un file tracciato cancellato. */
export function contentDigest(root, relPath) {
	const path = join(root, relPath);
	let stat;
	try {
		stat = lstatSync(path);
	} catch (error) {
		if (error.code === 'ENOENT') return '<deleted>';
		throw error;
	}
	if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`Input non classificato: ${relPath}`);
	return sha256(readFileSync(path));
}

/** Coppie [percorso, hash] per gli input indicati; qualsiasi dubbio lancia. */
export function hashFiles(root, relPaths) {
	return [...new Set(relPaths)].sort().map((rel) => [rel, contentDigest(root, rel)]);
}
