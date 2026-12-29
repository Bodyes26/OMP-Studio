import type { HostSummary, RemoteProject } from '../../src/protocol.ts';

export function project(patch: Partial<RemoteProject> & { id: string }): RemoteProject {
	return {
		name: patch.id,
		hue: 200,
		active: true,
		lanes: [],
		attention: [],
		tasks: [],
		autoDispatch: false,
		canRunTask: true,
		runBlockReason: null,
		...patch
	};
}

export function host(id: string, online: boolean, name = id): HostSummary {
	return {
		id,
		name,
		platform: 'macos',
		appVersion: '1.0.0',
		features: [],
		online,
		pairedAt: 0,
		lastSeenAt: null
	};
}
