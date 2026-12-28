/**
 * Mutua esclusione fra comandi npm che riscrivono la stessa cartella generata.
 * Due agenti che lanciano insieme lo stesso controllo si mettono in fila: chi
 * arriva secondo trova il lavoro gia' fatto invece di sovrascriverlo a meta'.
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isProcessAlive } from './nightly-lock.mjs';

const RETRY_MS = 200;
// Creazione e scrittura del PID sono due passi: un file vuoto da cosi' tanto e' un avvio ucciso a meta'.
const EMPTY_LOCK_MS = 10_000;

/** PID del detentore, oppure null se il file e' sparito o non ancora scritto. */
function readOwner(lockPath) {
	try {
		return Number(readFileSync(lockPath, 'utf8')) || null;
	} catch {
		return null;
	}
}

function isAbandoned(lockPath) {
	const owner = readOwner(lockPath);
	if (owner !== null) return !isProcessAlive(owner);
	const stats = statSync(lockPath, { throwIfNoEntry: false });
	return stats !== undefined && Date.now() - stats.mtimeMs > EMPTY_LOCK_MS;
}

/**
 * @template T
 * @param {string} lockPath File di lock, in una cartella ignorata da git.
 * @param {() => Promise<T>} callback
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<T>}
 */
export async function withFileLock(lockPath, callback, { signal } = {}) {
	mkdirSync(dirname(lockPath), { recursive: true });
	for (;;) {
		signal?.throwIfAborted();
		try {
			writeFileSync(lockPath, String(process.pid), { flag: 'wx' });
			break;
		} catch (error) {
			if (error?.code !== 'EEXIST') throw error;
		}
		// Un comando ucciso non toglie il suo file: vale solo finche' il processo e' vivo.
		if (isAbandoned(lockPath)) rmSync(lockPath, { force: true });
		else await delay(RETRY_MS, undefined, { signal });
	}
	try {
		return await callback();
	} finally {
		if (readOwner(lockPath) === process.pid) rmSync(lockPath, { force: true });
	}
}
