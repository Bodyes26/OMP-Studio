import type { Server } from 'bun';
import { randomBytes } from 'node:crypto';
import { hashSecret, generateSecret, tokensMatch, generatePairingCode } from './auth.ts';
import type { RelayConfig } from './config.ts';
import {
	API,
	CloseCode,
	formatPairingCode,
	MIN_HOST_PROTOCOL_VERSION,
	normalizePairingCode,
	PAIRING_CODE_TTL_MS,
	PROTOCOL,
	SESSION_COOKIE,
	type HealthResponse,
	type PairDeviceRequest,
	type PairDeviceResponse,
	type PairHostRequest,
	type PairHostResponse,
	type CreateCodeRequest,
	type CreateCodeResponse,
	type SessionResponse,
	type DevicesResponse,
	type HostsResponse,
	type PairingKind,
	type Platform,
	type SavePushSubscriptionRequest,
	type SavePushSubscriptionResponse,
	type DeletePushSubscriptionRequest,
	type VapidPublicKeyResponse,
	type PublishPreviewRequest,
	type PublishPreviewResponse,
	PREVIEW_MAX_HTML_BYTES,
	PREVIEW_PATH_PREFIX,
	MAILBOX_MAX_BYTES,
	MAILBOX_TTL_MS,
	HANDOFF_TTL_MS,
	type HostInfoResponse,
	type MailboxDepositRequest,
	type MailboxDepositResponse,
	type MailboxWithdrawResponse,
	type HandoffCreateRequest,
	type HandoffCreateResponse,
	type HostDevicesResponse
} from './protocol.ts';
import { isValidAuth, isValidP256dh, isValidPushEndpoint, type VapidKeyPair } from './vapid.ts';
import { normalizePushLanguage } from './pushText.ts';
import { extractClientKey, type RateLimiter } from './ratelimit.ts';
import type { RelayWsData, SocketHub } from './sockets.ts';
import { PreviewStore, servePreview } from './previews.ts';
import { servePwa } from './static.ts';
import { MAX_ACTIVE_CODES_PER_DEVICE, type DeviceRecord, type HostRecord, type RelayStore } from './store.ts';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const BASE_HEADERS: Record<string, string> = {
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'no-referrer',
	'Cache-Control': 'no-store'
};

const PUBLIC_DIR = new URL('../public/', import.meta.url);

const DIAG_ASSETS: Record<string, { file: string; type: string }> = {
	'/diag': { file: 'diag.html', type: 'text/html; charset=utf-8' },
	'/diag.js': { file: 'diag.js', type: 'text/javascript; charset=utf-8' },
	'/diag.css': { file: 'diag.css', type: 'text/css; charset=utf-8' }
};

const HOST_PATTERN = /^[A-Za-z0-9.-]+(:\d{1,5})?$/;

function pageCsp(host: string | null): string {
	const sockets = host && HOST_PATTERN.test(host) ? ` wss://${host} ws://${host}` : '';
	return [
		"default-src 'none'",
		"script-src 'self'",
		"style-src 'self'",
		`connect-src 'self'${sockets}`,
		"base-uri 'none'",
		"form-action 'none'",
		"frame-ancestors 'none'"
	].join('; ');
}

export function apiError(code: string, message: string, status: number): Response {
	return Response.json(
		{ error: { code, message } },
		{ status, headers: BASE_HEADERS }
	);
}

/**
 * Unico percorso di invalidazione di un telefono nel relay (S11-L2): revoca
 * da Studio, revoca dalla PWA e logout passano tutti da qui, cosi' sessioni,
 * push, lavori rinviati e anteprime cadono insieme.
 *
 * La titolarita' della revoca resta dove era (chi puo' revocare chi lo decide
 * il chiamante con le stesse guardie di prima); qui si spegne tutto cio' che
 * vive nel relay. `false` solo se il dispositivo non esiste.
 */
function invalidateDevice(
	deviceId: string,
	store: RelayStore,
	socketHub: SocketHub,
	previews: PreviewStore
): boolean {
	if (!store.invalidateDevice(deviceId)) return false;
	// Prima le anteprime: la generazione di revoca cambia subito, quindi una
	// pubblicazione ancora in volo non entra e nessun URL resta servibile.
	previews.removeForDevice(deviceId);
	// Poi i socket: chi era collegato riceve `revoked` e non parla piu'.
	socketHub.revokeDeviceSockets(deviceId);
	return true;
}

function getRelayOrigin(req: Request): string {
	const url = new URL(req.url);
	const forwardedProto = req.headers.get('x-forwarded-proto')?.trim();
	const scheme = forwardedProto ? forwardedProto.split(',')[0].trim() : url.protocol.replace(':', '');
	const host = req.headers.get('host')?.trim() || url.host;
	return `${scheme}://${host}`.toLowerCase();
}

function isSameOrigin(req: Request): boolean {
	const origin = req.headers.get('origin');
	if (!origin) return false;
	return origin.toLowerCase() === getRelayOrigin(req);
}

function isRequestHttps(req: Request): boolean {
	if (req.url.startsWith('https:')) return true;
	const proto = req.headers.get('x-forwarded-proto');
	return proto ? proto.split(',')[0].trim() === 'https' : false;
}

function parseCookies(header: string | null): Record<string, string> {
	const cookies: Record<string, string> = {};
	if (!header) return cookies;
	for (const part of header.split(';')) {
		const [k, v] = part.trim().split('=');
		if (k && v) {
			try {
				cookies[k] = decodeURIComponent(v);
			} catch {
				// Cookie di un'altra app sullo stesso host: non deve fermare la richiesta.
			}
		}
	}
	return cookies;
}

async function parseBody<T>(req: Request): Promise<T | null> {
	try {
		return (await req.json()) as T;
	} catch {
		return null;
	}
}

/**
 * Gestore principale di tutte le richieste HTTP e degli upgrade WebSocket del relay.
 */
export async function handleRequest(
	req: Request,
	server: Server<RelayWsData>,
	config: RelayConfig,
	store: RelayStore,
	rateLimiter: RateLimiter,
	socketHub: SocketHub,
	previews: PreviewStore,
	vapidKeys?: VapidKeyPair
): Promise<Response> {
	const url = new URL(req.url);
	const pathname = url.pathname;

	// Endpoint di sanita' pubblico per monitoraggio e verifica compatibilita' delle versioni.
	if (pathname === '/healthz') {
		if (req.method !== 'GET' && req.method !== 'HEAD') {
			return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		}
		const health: HealthResponse = {
			ok: true,
			service: 'omp-studio-relay',
			version: config.version,
			protocol: {
				name: PROTOCOL.name,
				min: MIN_HOST_PROTOCOL_VERSION,
				max: PROTOCOL.version
			}
		};
		return Response.json(health, { headers: BASE_HEADERS });
	}

	// Pagine e risorse della console di diagnostica esistente.
	const diagAsset = DIAG_ASSETS[pathname];
	if (diagAsset) {
		if (req.method !== 'GET' && req.method !== 'HEAD') {
			return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		}
		return new Response(Bun.file(new URL(diagAsset.file, PUBLIC_DIR)), {
			headers: {
				...BASE_HEADERS,
				'Content-Type': diagAsset.type,
				'Content-Security-Policy': pageCsp(req.headers.get('host'))
			}
		});
	}

	// Upgrade WebSocket per la console di diagnostica.
	if (pathname === '/v1/diag') {
		if (socketHub.getDiagSessionsCount() >= config.maxDiagSessions) {
			return new Response('Too many diagnostic sessions', { status: 429, headers: BASE_HEADERS });
		}
		const upgraded = server.upgrade(req, {
			data: {
				kind: 'diag',
				authed: false,
				authedAt: 0,
				seq: 0
			}
		});
		return upgraded ? (undefined as unknown as Response) : new Response('Expected a WebSocket upgrade', { status: 426, headers: BASE_HEADERS });
	}

	// Upgrade WebSocket per la macchina (Studio).
	if (pathname === API.hostSocket) {
		const clientKey = extractClientKey(req, server.requestIP(req)?.address);
		const now = Date.now();

		// Verifica credenziale PRIMA di qualunque limite (segreti a 256 bit): una valida passa sempre
		const auth = req.headers.get('authorization');
		const credential = auth && auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : null;
		const host = credential ? store.getHostByCredentialHash(hashSecret(credential)) : null;

		if (!host) {
			if (rateLimiter.isWsRateLimited(clientKey, now)) {
				return apiError('rate_limited', 'Too many authentication failures', 429);
			}
			rateLimiter.recordWsFailure(clientKey, now);
			return apiError('unauthorized', 'Missing or invalid host credential', 401);
		}

		const upgraded = server.upgrade(req, {
			data: {
				kind: 'host',
				hostId: host.id,
				credentialHash: host.credentialHash,
				lastInboundAt: now,
				authed: true,
				helloReceived: false,
				firstSnapshotReceived: false,
				lastAcceptedSeq: 0,
				features: [],
				latestState: null,
				stateReceivedAt: null,
				lastPersistedAt: 0,
				dirty: false,
				pingSeq: 0
			}
		});
		return upgraded ? (undefined as unknown as Response) : new Response('Expected a WebSocket upgrade', { status: 426, headers: BASE_HEADERS });
	}

	// Upgrade WebSocket per il client (PWA).
	if (pathname === API.clientSocket) {
		if (!isSameOrigin(req)) {
			return apiError('forbidden_origin', 'Invalid or missing Origin header', 403);
		}

		const clientKey = extractClientKey(req, server.requestIP(req)?.address);
		const now = Date.now();

		// Verifica sessione PRIMA di qualunque limite: un dispositivo valido passa sempre
		const cookies = parseCookies(req.headers.get('cookie'));
		const token = cookies[SESSION_COOKIE];
		const device = token ? store.findDeviceBySessionHash(hashSecret(token)) : null;

		if (!device || device.revoked) {
			if (rateLimiter.isWsRateLimited(clientKey, now)) {
				return apiError('rate_limited', 'Too many authentication failures', 429);
			}
			rateLimiter.recordWsFailure(clientKey, now);
			return apiError('unauthorized', 'Session missing, expired or revoked', 401);
		}

		const upgraded = server.upgrade(req, {
			data: {
				kind: 'client',
				deviceId: device.id,
				deviceName: device.name,
				lastInboundAt: now,
				authed: true,
				helloReceived: false,
				pingSeq: 0
			}
		});
		return upgraded ? (undefined as unknown as Response) : new Response('Expected a WebSocket upgrade', { status: 426, headers: BASE_HEADERS });
	}

	// ---------------------------------------------------------------------------
	// API HTTP REST
	// ---------------------------------------------------------------------------

	// Abbinamento dispositivo client.
	if (pathname === API.pairDevice) {
		if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });

		const origin = req.headers.get('origin');
		if (origin && origin.toLowerCase() !== getRelayOrigin(req)) {
			return apiError('forbidden_origin', 'Invalid Origin header', 403);
		}

		const body = await parseBody<PairDeviceRequest>(req);
		if (!body || typeof body.name !== 'string' || !body.name.trim()) {
			return apiError('bad_request', 'Missing or invalid device name', 400);
		}

		// Controllo limiti ed esecuzione autenticazione nello stesso tick sincrono post-body
		const clientKey = extractClientKey(req, server.requestIP(req)?.address);
		const now = Date.now();
		if (rateLimiter.isPairingRateLimited(clientKey, now)) {
			return apiError('rate_limited', 'Too many authentication failures', 429);
		}

		let issuedByHost: string | null = null;
		let authed = false;
		if (typeof body.adminToken === 'string' && body.adminToken) {
			authed = tokensMatch(body.adminToken, config.adminToken);
		} else if (typeof body.code === 'string' && body.code) {
			const normalized = normalizePairingCode(body.code);
			if (normalized) {
				// R-REM-25: il codice puo' venire da un telefono o da un host;
				// `issuedByHost` lega il nuovo dispositivo all'host che lo ha
				// generato, cosi' solo lui potra' revocarlo (R-MI-52).
				const consumed = store.consumeDeviceCode(hashSecret(normalized), now);
				issuedByHost = consumed?.hostId ?? null;
				authed = consumed !== null;
			}
		}

		if (!authed) {
			rateLimiter.recordPairingFailure(clientKey, now);
			return apiError('unauthorized', 'Invalid admin token or pairing code', 401);
		}

		const sessionToken = generateSecret();
		const device = store.createDevice(body.name.trim(), hashSecret(sessionToken), now, issuedByHost);

		const isHttps = isRequestHttps(req);
		let cookie = `${SESSION_COOKIE}=${sessionToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;
		if (isHttps) cookie += '; Secure';

		const resBody: PairDeviceResponse = { device };
		return Response.json(resBody, {
			headers: {
				...BASE_HEADERS,
				'Set-Cookie': cookie
			}
		});
	}

	// Abbinamento macchina host.
	if (pathname === API.pairHost) {
		if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });

		const origin = req.headers.get('origin');
		if (origin && origin.toLowerCase() !== getRelayOrigin(req)) {
			return apiError('forbidden_origin', 'Invalid Origin header', 403);
		}

		const body = await parseBody<PairHostRequest>(req);
		if (
			!body ||
			typeof body.hostId !== 'string' ||
			!UUID_REGEX.test(body.hostId) ||
			typeof body.name !== 'string' ||
			!body.name.trim() ||
			typeof body.platform !== 'string' ||
			!['windows', 'macos', 'linux'].includes(body.platform) ||
			typeof body.appVersion !== 'string' ||
			!body.appVersion.trim()
		) {
			return apiError('bad_request', 'Invalid host registration parameters', 400);
		}

		// Controllo limiti e verifica codice nello stesso tick sincrono post-body
		const clientKey = extractClientKey(req, server.requestIP(req)?.address);
		const now = Date.now();
		if (rateLimiter.isPairingRateLimited(clientKey, now)) {
			return apiError('rate_limited', 'Too many authentication failures', 429);
		}

		const normalized = typeof body.code === 'string' ? normalizePairingCode(body.code) : null;
		if (!normalized || !store.consumePairingCode(hashSecret(normalized), 'host', now)) {
			rateLimiter.recordPairingFailure(clientKey, now);
			return apiError('unauthorized', 'Invalid or expired host pairing code', 401);
		}

		const credential = generateSecret();
		socketHub.closeHostIfConnected(body.hostId, CloseCode.replaced, 're-paired with new credential');
		store.upsertHost(
			body.hostId,
			body.name.trim(),
			body.platform as Platform,
			body.appVersion.trim(),
			hashSecret(credential),
			now
		);

		socketHub.broadcastToClients({ type: 'hosts', hosts: socketHub.getAllHostSummaries() });

		const resBody: PairHostResponse = { hostId: body.hostId, credential };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// Recupero sessione dispositivo corrente.
	if (pathname === API.session) {
		if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		const device = authenticateDevice(req, store);
		if (!device) return apiError('unauthorized', 'Unauthorized session', 401);

		store.touchDevice(device.id, Date.now());
		const resBody: SessionResponse = { device: { id: device.id, name: device.name } };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// Logout e revoca del dispositivo corrente.
	if (pathname === API.logout) {
		if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!isSameOrigin(req)) return apiError('forbidden_origin', 'Invalid Origin header', 403);

		const device = authenticateDevice(req, store);
		if (!device) return apiError('unauthorized', 'Unauthorized session', 401);

		invalidateDevice(device.id, store, socketHub, previews);

		const isHttps = isRequestHttps(req);
		let cookie = `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
		if (isHttps) cookie += '; Secure';

		return Response.json({ ok: true }, { headers: { ...BASE_HEADERS, 'Set-Cookie': cookie } });
	}

	// Creazione di un codice di abbinamento temporaneo.
	if (pathname === API.codes) {
		if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!isSameOrigin(req)) return apiError('forbidden_origin', 'Invalid Origin header', 403);

		const body = await parseBody<CreateCodeRequest>(req);
		if (!body || (body.kind !== 'device' && body.kind !== 'host')) {
			return apiError('bad_request', 'Invalid pairing kind', 400);
		}

		// Autenticazione sincrona post-body: se il dispositivo e' stato revocato durante il parsing, la richiesta fallisce
		const device = authenticateDevice(req, store);
		if (!device) return apiError('unauthorized', 'Unauthorized session', 401);

		const now = Date.now();
		// Elimina codici usati o scaduti prima di valutare la quota attiva
		store.prunePairingCodes(now);

		if (store.countActiveCodesForDevice(device.id, now) >= MAX_ACTIVE_CODES_PER_DEVICE) {
			return apiError('rate_limited', 'Too many active pairing codes for device', 429);
		}

		const rawCode = generatePairingCode();
		const normalized = normalizePairingCode(rawCode);
		if (!normalized) return apiError('bad_request', 'Failed to generate code', 400);
		const expiresAt = now + PAIRING_CODE_TTL_MS;
		store.createPairingCode(hashSecret(normalized), body.kind as PairingKind, device.id, expiresAt);

		const resBody: CreateCodeResponse = {
			code: formatPairingCode(normalized),
			kind: body.kind,
			expiresAt
		};
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// ---------------------------------------------------------------------------
	// Endpoint autenticati dall'host (R-MI-52, R-MI-55, R-MI-56, R-REM-25)
	// ---------------------------------------------------------------------------

	// Chi e' l'host che parla: credenziale a 256 bit, come il socket.
	const host = hostFromRequest(req, store);

	// R-MI-56: il server dichiara il proprio relay iroh. Solo a chi si
	// autentica, cosi' l'indirizzo non e' pubblico.
	if (pathname === API.hostInfo) {
		if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!host) return apiError('unauthorized', 'Missing or invalid host credential', 401);
		const resBody: HostInfoResponse = { irohRelay: config.irohRelay ?? null };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// R-REM-25: il codice di un nuovo telefono, generato dall'host. Stessa
	// logica e stessa quota dei codici creati dalla PWA (`API.codes`).
	if (pathname === API.hostCodes) {
		if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!host) return apiError('unauthorized', 'Missing or invalid host credential', 401);
		const body = await parseBody<CreateCodeRequest>(req);
		if (!body || body.kind !== 'device') {
			return apiError('bad_request', 'Hosts can only create device codes', 400);
		}
		const now = Date.now();
		store.prunePairingCodes(now);
		if (store.countActiveCodesForHost(host.id, now) >= MAX_ACTIVE_CODES_PER_DEVICE) {
			return apiError('rate_limited', 'Too many active pairing codes for this host', 429);
		}
		const rawCode = generatePairingCode();
		const normalized = normalizePairingCode(rawCode);
		if (!normalized) return apiError('bad_request', 'Failed to generate code', 400);
		const expiresAt = now + PAIRING_CODE_TTL_MS;
		store.createHostPairingCode(hashSecret(normalized), host.id, expiresAt);
		const resBody: CreateCodeResponse = { code: formatPairingCode(normalized), kind: 'device', expiresAt };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// R-MI-55: deposito del codice corto, ancorato all'host che lo deposita.
	if (pathname === API.hostMailbox) {
		if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!host) return apiError('unauthorized', 'Missing or invalid host credential', 401);
		const body = await parseBody<MailboxDepositRequest>(req);
		if (!body || !isMailboxId(body.id) || typeof body.payload !== 'string' || body.payload.length < 32) {
			return apiError('bad_request', 'Invalid mailbox deposit', 400);
		}
		if (body.payload.length > MAILBOX_MAX_BYTES) {
			return apiError('payload_too_large', 'Mailbox payload too large', 413);
		}
		const now = Date.now();
		store.pruneMailbox(now);
		const expiresAt = store.depositMailbox(body.id, body.payload, host.id, now + MAILBOX_TTL_MS);
		const resBody: MailboxDepositResponse = { expiresAt };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// R-MI-52/R-REM-39: telefoni abbinati a questo host, per il permesso di cattura.
	if (pathname === API.hostDeviceList) {
		if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!host) return apiError('unauthorized', 'Missing or invalid host credential', 401);
		const resBody: HostDevicesResponse = { devices: store.listDevicesForHost(host.id) };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// R-REM-37: QR monouso per il punto della chat. Non è un codice di abbinamento:
	// si apre solo da un telefono già abbinato e scade dopo due minuti.
	if (pathname === API.hostHandoff) {
		if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!host) return apiError('unauthorized', 'Missing or invalid host credential', 401);
		const body = await parseBody<HandoffCreateRequest>(req);
		const validText = (value: unknown, max: number): value is string =>
			typeof value === 'string' && value.trim().length > 0 && value.length <= max;
		if (
			!body ||
			!validText(body.projectId, 256) ||
			!validText(body.laneId, 128) ||
			!validText(body.messageId, 256)
		) {
			return apiError('bad_request', 'Invalid handoff target', 400);
		}
		const now = Date.now();
		const expiresAt = now + HANDOFF_TTL_MS;
		const token = randomBytes(32).toString('base64url');
		const created = store.createHandoffCode(
			hashSecret(token),
			host.id,
			body.projectId,
			body.laneId,
			body.messageId,
			expiresAt,
			now
		);
		if (!created) {
			return apiError('rate_limited', 'Too many active handoff codes for this host', 429);
		}
		const resBody: HandoffCreateResponse = {
			token,
			url: `${getRelayOrigin(req)}${API.handoffPage}${token}`,
			expiresAt
		};
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// R-REM-37: pagina aperta dalla fotocamera del telefono. Senza una sessione
	// valida non consuma il token e non rivela nulla; con una sessione valida lo
	// consuma una sola volta e apre il messaggio esatto.
	if (pathname.startsWith(API.handoffPage)) {
		// Solo una navigazione GET consume il codice monouso (R-REM-37): un
		// HEAD di un link checker non deve bruciare il QR.
		if (req.method !== 'GET') {
			return new Response(null, {
				status: 405,
				headers: { ...BASE_HEADERS, Allow: 'GET' }
			});
		}
		const redirect = (code: string) =>
			new Response(null, {
				status: 302,
				headers: { ...BASE_HEADERS, Location: `/?handoff=${code}` }
			});
		const token = pathname.slice(API.handoffPage.length);
		if (!/^[A-Za-z0-9_-]{20,128}$/.test(token)) return redirect('expired');
		const device = authenticateDevice(req, store);
		if (!device) return redirect('unavailable');
		const target = store.consumeHandoffCode(hashSecret(token), Date.now());
		if (!target || !store.getHost(target.hostId)) return redirect('expired');
		const params = new URLSearchParams({
			host: target.hostId,
			project: target.projectId,
			lane: target.laneId,
			message: target.messageId
		});
		return new Response(null, {
			status: 302,
			headers: { ...BASE_HEADERS, Location: `/?${params.toString()}` }
		});
	}

	// R-MI-52: un host revoca un telefono che ha abbinato lui.
	if (pathname.startsWith(API.hostDevices)) {
		if (req.method !== 'DELETE') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!host) return apiError('unauthorized', 'Missing or invalid host credential', 401);
		const deviceId = pathname.slice(API.hostDevices.length);
		if (!deviceId || !store.deviceBelongsToHost(deviceId, host.id)) {
			// Un dispositivo altrui non si tocca: per questo host «non esiste».
			return apiError('not_found', 'Device not found for this host', 404);
		}
		invalidateDevice(deviceId, store, socketHub, previews);
		return Response.json({ ok: true }, { headers: BASE_HEADERS });
	}

	// R-MI-55: ritiro del deposito, una volta sola e senza autenticazione. Il
	// segreto e' il codice corto: senza la chiave il cifrato non si apre.
	if (pathname.startsWith(API.mailbox)) {
		if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		const id = pathname.slice(API.mailbox.length);
		if (!isMailboxId(id)) return apiError('bad_request', 'Invalid mailbox id', 400);
		const clientKey = extractClientKey(req, server.requestIP(req)?.address);
		const now = Date.now();
		// R-MI-55: chi prova a indovinare un codice corto consuma il proprio
		// limite (10 tentativi ogni 15 minuti). Solo per indirizzo: un attacco
		// non deve poter fermare l'abbinamento di tutte le altre macchine.
		if (rateLimiter.isMailboxRateLimited(clientKey, now)) {
			return apiError('rate_limited', 'Too many attempts', 429);
		}
		const payload = store.withdrawMailbox(id, now);
		if (!payload) {
			rateLimiter.recordMailboxFailure(clientKey, now);
			return apiError('not_found', 'Mailbox not found, expired or already withdrawn', 404);
		}
		const resBody: MailboxWithdrawResponse = { payload };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// Elenco dei dispositivi registrati.
	if (pathname === API.devices) {
		if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		const currentDevice = authenticateDevice(req, store);
		if (!currentDevice) return apiError('unauthorized', 'Unauthorized session', 401);

		const devices = store.listDevices().map((d) => ({
			id: d.id,
			name: d.name,
			createdAt: d.createdAt,
			lastSeenAt: d.lastSeenAt,
			current: d.id === currentDevice.id,
			online: socketHub.isDeviceOnline(d.id)
		}));

		const resBody: DevicesResponse = { devices };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// Revoca di un dispositivo specifico.
	if (pathname.startsWith('/v1/devices/')) {
		if (req.method !== 'DELETE') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!isSameOrigin(req)) return apiError('forbidden_origin', 'Invalid Origin header', 403);

		const currentDevice = authenticateDevice(req, store);
		if (!currentDevice) return apiError('unauthorized', 'Unauthorized session', 401);

		const targetId = pathname.slice('/v1/devices/'.length);
		if (!invalidateDevice(targetId, store, socketHub, previews)) {
			return apiError('not_found', 'Device not found', 404);
		}
		return Response.json({ ok: true }, { headers: BASE_HEADERS });
	}

	// Elenco delle macchine registrate.
	if (pathname === API.hosts) {
		if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		const currentDevice = authenticateDevice(req, store);
		if (!currentDevice) return apiError('unauthorized', 'Unauthorized session', 401);

		const resBody: HostsResponse = { hosts: socketHub.getAllHostSummaries() };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// Eliminazione e revoca di una macchina registrata.
	if (pathname.startsWith('/v1/hosts/')) {
		if (req.method !== 'DELETE') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!isSameOrigin(req)) return apiError('forbidden_origin', 'Invalid Origin header', 403);

		const currentDevice = authenticateDevice(req, store);
		if (!currentDevice) return apiError('unauthorized', 'Unauthorized session', 401);

		const targetId = pathname.slice('/v1/hosts/'.length);
		socketHub.closeHostIfConnected(targetId, CloseCode.revoked, 'host deleted');
		const deleted = store.deleteHost(targetId);
		if (!deleted) return apiError('not_found', 'Host not found', 404);

		socketHub.broadcastToClients({ type: 'hosts', hosts: socketHub.getAllHostSummaries() });
		return Response.json({ ok: true }, { headers: BASE_HEADERS });
	}

	// Recupero chiave pubblica VAPID per Web Push.
	if (pathname === API.pushVapidPublicKey) {
		if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		const device = authenticateDevice(req, store);
		if (!device) return apiError('unauthorized', 'Unauthorized session', 401);

		if (!vapidKeys) {
			return apiError('service_unavailable', 'VAPID keys not ready', 503);
		}

		const resBody: VapidPublicKeyResponse = { publicKey: vapidKeys.publicKey };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// Registrazione di una sottoscrizione Web Push.
	if (pathname === API.pushSubscriptions && req.method === 'POST') {
		if (!isSameOrigin(req)) return apiError('forbidden_origin', 'Invalid Origin header', 403);

		const device = authenticateDevice(req, store);
		if (!device) return apiError('unauthorized', 'Unauthorized session', 401);

		const body = await parseBody<SavePushSubscriptionRequest>(req);
		if (
			!body ||
			!body.subscription ||
			!isValidPushEndpoint(body.subscription.endpoint) ||
			!isValidP256dh(body.subscription.keys?.p256dh) ||
			!isValidAuth(body.subscription.keys?.auth)
		) {
			return apiError('bad_request', 'Invalid push subscription parameters', 400);
		}

		const userAgent = typeof body.userAgent === 'string'
			? body.userAgent.slice(0, 500)
			: (req.headers.get('user-agent')?.slice(0, 500) ?? null);

		// Lingua delle notifiche: i client vecchi non la mandano e restano in inglese.
		const language = normalizePushLanguage(body.language);

		const subscriptionId = store.savePushSubscription(
			device.id,
			body.subscription.endpoint,
			body.subscription.keys.p256dh,
			body.subscription.keys.auth,
			userAgent,
			language,
			Date.now()
		);

		const resBody: SavePushSubscriptionResponse = { ok: true, subscriptionId };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// Cancellazione di una o tutte le sottoscrizioni Web Push del dispositivo.
	if (pathname === API.pushSubscriptions && req.method === 'DELETE') {
		if (!isSameOrigin(req)) return apiError('forbidden_origin', 'Invalid Origin header', 403);

		const device = authenticateDevice(req, store);
		if (!device) return apiError('unauthorized', 'Unauthorized session', 401);

		const body = await parseBody<DeletePushSubscriptionRequest>(req);
		store.deletePushSubscriptionsForDevice(device.id, body?.endpoint);

		return Response.json({ ok: true }, { headers: BASE_HEADERS });
	}

	// Pubblicazione di un prototipo HTML dalla PWA: il relay lo serve poi con una CSP
	// propria (vedi `servePreview`), che la PWA stessa non ammette per i suoi script.
	if (pathname === API.preview) {
		if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: BASE_HEADERS });
		if (!isSameOrigin(req)) return apiError('forbidden_origin', 'Invalid Origin header', 403);

		const device = authenticateDevice(req, store);
		if (!device) return apiError('unauthorized', 'Unauthorized session', 401);

		// S11-L2: la generazione si legge prima del corpo. Se il telefono viene
		// revocato mentre la risposta e' in volo, `put` la trova cambiata e non
		// pubblica: nessun URL nuovo sopravvive alla revoca.
		const epoch = previews.revocationEpoch(device.id);

		// HTTP/2 e proxy possono omettere Content-Length: il limite si applica
		// ai byte letti, non a un'intestazione controllata dal chiamante.
		const maxBodyBytes = PREVIEW_MAX_HTML_BYTES * 6 + 1024;
		const reader = req.body?.getReader();
		if (!reader) return apiError('bad_request', 'html required', 400);
		const decoder = new TextDecoder();
		let json = '';
		let received = 0;
		try {
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				received += value.byteLength;
				if (received > maxBodyBytes) {
					await reader.cancel();
					return apiError('payload_too_large', 'Preview too large', 413);
				}
				json += decoder.decode(value, { stream: true });
			}
			json += decoder.decode();
		} catch {
			return apiError('bad_request', 'Invalid request body', 400);
		} finally {
			reader.releaseLock();
		}
		let body: PublishPreviewRequest | null = null;
		try {
			body = JSON.parse(json);
		} catch {
			return apiError('bad_request', 'Invalid JSON', 400);
		}
		if (!body || typeof body.html !== 'string' || body.html.length === 0) {
			return apiError('bad_request', 'html required', 400);
		}
		const id = previews.put(device.id, body.html, Date.now(), epoch);
		if (!id) {
			// Revoca arrivata durante la lettura: il telefono non deve ricevere
			// un URL che il relay non serve piu'.
			if (previews.revocationEpoch(device.id) !== epoch) {
				return apiError('unauthorized', 'Session revoked', 401);
			}
			return apiError('payload_too_large', 'Preview too large', 413);
		}

		const resBody: PublishPreviewResponse = { url: `${PREVIEW_PATH_PREFIX}${id}/` };
		return Response.json(resBody, { headers: BASE_HEADERS });
	}

	// Lettura tramite id segreto: il documento isolato non dipende dalla sessione
	// della PWA e non riceve nessuna credenziale nel contenuto pubblicato.
	if (pathname.startsWith(PREVIEW_PATH_PREFIX)) {
		return servePreview(req, pathname.slice(PREVIEW_PATH_PREFIX.length), previews);
	}

	// Qualsiasi percorso sotto /v1/ non gestito e' un endpoint API sconosciuto.
	if (pathname.startsWith('/v1/')) {
		return apiError('not_found', 'Not found', 404);
	}

	// Tutto cio' che non e' API viene servito come file statico PWA o fallback SPA.
	return servePwa(req, config.webDir);
}

/**
 * R-MI-52, R-MI-55, R-MI-56, R-REM-25: l'host si autentica come sul socket,
 * `Authorization: Bearer <credential>`. Nessun limite di velocita' qui: la
 * credenziale e' un segreto a 256 bit e un rifiuto non apre nulla.
 */
function hostFromRequest(req: Request, store: RelayStore): HostRecord | null {
	const header = req.headers.get('authorization');
	if (!header || !header.startsWith('Bearer ')) return null;
	const credential = header.slice('Bearer '.length).trim();
	if (!credential) return null;
	// `getHostByCredentialHash` restituisce solo macchine registrate: una
	// credenziale revocata non ha piu' riga in tabella.
	return store.getHostByCredentialHash(hashSecret(credential));
}

/**
 * `mailboxId` e' il derivato Argon2id esadecimale del codice corto (64
 * caratteri): il relay lo tratta come opaco e non lo ricalcola mai (RV-R5, D4).
 */
function isMailboxId(value: string): boolean {
	return /^[0-9a-f]{64}$/.test(value);
}

function authenticateDevice(req: Request, store: RelayStore): DeviceRecord | null {
	const cookies = parseCookies(req.headers.get('cookie'));
	const token = cookies[SESSION_COOKIE];
	if (!token) return null;
	const device = store.findDeviceBySessionHash(hashSecret(token));
	if (!device || device.revoked) return null;
	return device;
}
