/**
 * File Docker del server di collegamento (Studio Remote + ponte iroh), generati
 * nella guida: le due chiavi nascono qui e non passano da nessun servizio.
 */

export const IROH_RELAY_IMAGE = 'n0computer/iroh-relay:v1.7.0';

export interface ServerPlan {
	domain: string;
	/** `true`: usa il reverse proxy gia' installato invece di aggiungere Caddy. */
	ownProxy: boolean;
	/** Rete Docker del proxy esistente. */
	network: string;
	adminToken: string;
	irohToken: string;
}

export function normalizeDomain(input: string): string {
	return input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/\.+$/, '');
}

export function validDomain(domain: string): boolean {
	const labels = domain.split('.');
	return labels.length >= 2 && labels.every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export function randomHex(bytes = 32): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function serverUrl(domain: string): string {
	return `https://studio.${domain}`;
}

export function buildServerFiles(plan: ServerPlan): Record<string, string> {
	const { domain, ownProxy, network, adminToken, irohToken } = plan;
	const joined = ownProxy ? '\n    networks: [proxy]' : '';
	const tail = ownProxy
		? `
networks:
  proxy:
    external: true
    name: ${network}
`
		: `
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    volumes: [./Caddyfile:/etc/caddy/Caddyfile:ro, caddy-data:/data]
`;
	const files: Record<string, string> = {
		'compose.yaml': `services:
  studio-relay:
    image: ghcr.io/bodyes26/omp-studio-relay:latest
    restart: unless-stopped
    env_file: .env
    volumes: [relay-data:/data]${joined}

  iroh-relay:
    image: ${IROH_RELAY_IMAGE}
    restart: unless-stopped
    command: ["--config-path", "/etc/iroh-relay.toml"]
    volumes: [./iroh-relay.toml:/etc/iroh-relay.toml:ro]${joined}
${tail}
volumes:
  relay-data:${ownProxy ? '' : '\n  caddy-data:'}
`,
		'.env': `RELAY_ADMIN_TOKEN=${adminToken}
RELAY_IROH_RELAY_URL=https://relay.${domain}
`,
		'iroh-relay.toml': `http_bind_addr = "0.0.0.0:3340"
enable_quic_addr_discovery = false
access.shared_token = ["${irohToken}"]
`
	};
	if (!ownProxy) {
		files.Caddyfile = `studio.${domain} {
    reverse_proxy studio-relay:8787
}
relay.${domain} {
    reverse_proxy iroh-relay:3340
}
`;
	}
	return files;
}

/** Nasconde le chiavi nell'anteprima: si vedono solo se lo si chiede. */
export function maskKeys(text: string): string {
	return text.replace(/[0-9a-f]{64}/g, '•'.repeat(24));
}
