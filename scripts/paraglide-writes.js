// @ts-nocheck: gira in Node, e il tsconfig dell'app non ne include i tipi.
// Scritture di Paraglide con un tetto, e con gli errori visibili.
//
// In produzione Paraglide genera un file per messaggio (oltre 17.000 con le
// dichiarazioni) e li apre tutti insieme. Windows ammette 8192 file aperti per
// processo: oltre quel numero il file nasce vuoto e Paraglide ignora l'errore
// (`Promise.allSettled`), quindi la build fallisce lontano dalla causa o perde
// dei testi. Qui se ne scrivono pochi alla volta e un errore ferma la build.

import fs from "node:fs";

/**
 * @param {(...args: any[]) => Promise<void>} write
 * @param {number} limit
 */
export function limitWrites(write, limit) {
  let active = 0;
  /** @type {(() => void)[]} */
  const waiting = [];
  /** @type {unknown} */
  let failure;
  return {
    /** @param {any[]} args */
    async writeFile(...args) {
      if (active < limit) active++;
      else {
        /** @type {PromiseWithResolvers<void>} */
        const { promise, resolve } = Promise.withResolvers();
        waiting.push(resolve);
        await promise;
      }
      try {
        await write(...args);
      } catch (error) {
        failure ??= error;
        throw error;
      } finally {
        // Il posto passa a chi aspetta: il conteggio cambia solo se nessuno attende.
        const next = waiting.shift();
        if (next) next();
        else active--;
      }
    },
    /** Lancia il primo errore di scrittura dall'ultimo controllo. */
    check() {
      const error = failure;
      failure = undefined;
      if (error) throw error;
    },
  };
}

const writes = limitWrites(fs.promises.writeFile, 256);

/** Da passare a `paraglideVitePlugin` come `fs`. */
export const paraglideFs = {
  ...fs,
  promises: { ...fs.promises, writeFile: writes.writeFile },
};

/** Va dopo il plugin di Paraglide: `sequential` aspetta che abbia finito di scrivere. */
export function paraglideWriteCheck() {
  return {
    name: "studio-paraglide-write-check",
    buildStart: {
      order: /** @type {const} */ ("post"),
      sequential: true,
      handler: () => writes.check(),
    },
  };
}
