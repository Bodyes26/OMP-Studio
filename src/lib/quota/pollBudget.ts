/**
 * Cadenza del poll di quota, in un modulo senza rune perche' la usano sia lo
 * store sia il test del budget (PERF-014, PF-015).
 *
 * A fuoco: 90 s, il tempo che l'utente guarda la chip. A riposo (finestra
 * visibile ma senza fuoco): 5 minuti, cioe' 12 giri in un'ora di quiete. Ogni
 * giro legge due volte (`usage_snapshot` e `usage_reset_list`), quindi il
 * budget e' 12 coppie di `omp usage` per ora a riposo; a finestra nascosta il
 * poller si ferma del tutto. Il TTL della cache nel backend e' lo stesso 90 s
 * (`omp_ops::USAGE_CACHE_TTL`): un giro a fuoco non trova mai la cache
 * scaduta per costruzione, un giro a riposo la trova e spawna.
 */
export const QUOTA_POLL_MS = 90_000;
export const QUOTA_IDLE_POLL_MS = 300_000;
/**
 * Dopo quanto senza gesti la finestra si considera "non in uso" anche se ha
 * ancora il fuoco (PF-015, PERF-014): il fuoco non e' attivita', e una finestra
 * lasciata aperta davanti non deve restare a 90 secondi per ore.
 */
export const QUOTA_QUIET_AFTER_MS = 120_000;
/**
 * Entro questo tempo una lettura non forzata riusa quella appena arrivata:
 * finestra delle quote, risveglio e accesso agenti la chiedono a raffica.
 */
export const QUOTA_REUSE_MS = 10_000;
