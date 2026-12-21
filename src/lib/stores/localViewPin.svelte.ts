/**
 * Store reattivo della colonna locale fissata (R-MI-96).
 *
 * Vive solo in memoria: chiudere la finestra azzera tutto, come chiede il
 * requisito. Il contenitore `$state` passa alla base pura come per
 * `laneSurfaceStore`.
 */

import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
import { LocalViewPinStore, type LanePinState } from '#lib/agent/localViewPin.ts';

export {
	MAX_PENDING_SURFACES,
	isKnownRemoteOrigin,
	localViewPinKey,
	pendingSurfaceFromEvent,
	type LanePinState,
	type PendingSurface,
	type PinnedSurfaceKind
} from '#lib/agent/localViewPin.ts';

const lanes = $state<Record<string, LanePinState>>({});

export const localViewPinStore = new LocalViewPinStore(lanes, LOCAL_MACHINE);
