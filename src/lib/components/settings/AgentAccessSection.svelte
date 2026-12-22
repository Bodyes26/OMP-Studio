<script lang="ts">
	// Accesso agenti locali (R-AGA-01…05): interruttore spento di fabbrica,
	// identita' dei client con permessi e progetti ammessi, revoca. Il token
	// resta nel file credenziale (0600): qui compare solo il suo percorso.
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { agentAccessStore, AGENT_SCOPES, type AgentAccessClient } from '#lib/agentAccess/store.svelte.ts';
	import { agentControl, type AgentJobRecord } from '#lib/agentAccess/control.svelte.ts';
	import type { AgentScope, JobStatus } from '#lib/agentAccess/protocol.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';

	const scopeLabels: Record<AgentScope, () => string> = {
		read: () => m.agent_access_scope_read(),
		queue: () => m.agent_access_scope_queue(),
		start: () => m.agent_access_scope_start(),
		answer: () => m.agent_access_scope_answer(),
		present: () => m.agent_access_scope_present(),
		manage: () => m.agent_access_scope_manage()
	};

	const jobLabels: Record<JobStatus, () => string> = {
		queued: () => m.agent_access_job_queued(),
		starting: () => m.agent_access_job_starting(),
		running: () => m.agent_access_job_running(),
		waiting: () => m.agent_access_job_waiting(),
		completed: () => m.agent_access_job_completed(),
		failed: () => m.agent_access_job_failed(),
		interrupted: () => m.agent_access_job_interrupted(),
		cancelled: () => m.agent_access_job_cancelled(),
		unknown: () => m.agent_access_job_unknown()
	};
	const MAX_JOBS = 30;

	/** Ricevuta aperta: la conversazione di quel lavoro non e' piu' in Studio. */
	let receipt = $state<string | null>(null);
	let copied = $state<string | null>(null);

	async function openJob(job: AgentJobRecord) {
		if (await agentAccessStore.openJob(job)) settingsStore.open = false;
		else receipt = job.jobId;
	}

	/** Forma `mcpServers`, letta dalla maggior parte dei client MCP. */
	function mcpConfig(client: AgentAccessClient): string {
		return JSON.stringify(
			{
				mcpServers: {
					'omp-studio': {
						command: 'node',
						args: [status?.adapterPath ?? ''],
						env: { OMP_STUDIO_MCP_CREDENTIAL: client.credentialPath }
					}
				}
			},
			null,
			2
		);
	}

	let newName = $state('');
	let newScopes = $state<AgentScope[]>(['read', 'queue', 'start', 'answer', 'present']);
	let newProjects = $state<string[]>([]);
	let newAllProjects = $state(false);
	/** Allargare un client esistente a tutti i progetti chiede conferma (R-AGA-20). */
	let widening = $state<AgentAccessClient | null>(null);
	let created = $state<AgentAccessClient | null>(null);
	let revoking = $state<AgentAccessClient | null>(null);

	const status = $derived(agentAccessStore.status);
	const projects = $derived(projectStore.localProjects.filter((project) => project.canonicalProjectPath && !project.external));

	onMount(() => {
		void agentAccessStore.load();
	});

	function toggle<T>(list: T[], value: T, on: boolean): T[] {
		return on ? (list.includes(value) ? list : [...list, value]) : list.filter((item) => item !== value);
	}

	function projectName(id: string): string {
		return projectStore.projects.find((project) => project.id === id)?.name ?? id;
	}

	async function create() {
		const client = await agentAccessStore.createClient(newName, newScopes, newProjects, newAllProjects);
		if (client) {
			created = client;
			newName = '';
			newProjects = [];
			newAllProjects = false;
		}
	}

	async function copy(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			copied = text;
		} catch {
			// Appunti non disponibili: il percorso resta selezionabile a mano.
		}
	}

	function formatTime(at: number | null): string {
		return at ? new Date(at).toLocaleString() : m.agent_access_never_used();
	}
</script>

<div class="settings-section">
	<div class="section-header">
		<h4>{m.agent_access_title()}</h4>
	</div>

	<p class="intro">{m.agent_access_intro()}</p>

	<div class="section-block">
		<div class="section-group">
			<div class="form-row">
				<div class="form-row-copy">
					<span id="agent-access-enabled-label" class="form-row-label">{m.agent_access_enable()}</span>
					<span id="agent-access-enabled-desc" class="form-row-desc">
						{#if !status}
							…
						{:else if !status.supported}
							{m.agent_access_unsupported()}
						{:else if status.enabled && status.listening}
							{m.agent_access_listening({ path: status.socketPath })}
						{:else if status.enabled}
							{m.agent_access_not_listening({ error: status.lastError ?? '' })}
						{:else}
							{m.agent_access_off()}
						{/if}
					</span>
				</div>
				<div class="form-row-control">
					<Switch
						id="agent-access-enabled"
						checked={status?.enabled ?? false}
						disabled={!status?.supported || agentAccessStore.busy}
						ariaLabelledBy="agent-access-enabled-label"
						ariaDescribedBy="agent-access-enabled-desc"
						onChange={(checked) => void agentAccessStore.setEnabled(checked)}
					/>
				</div>
			</div>
		</div>
	</div>

	{#if agentAccessStore.error}
		<p class="error" role="alert">{agentAccessStore.error}</p>
	{/if}

	<div class="section-block">
		<span class="block-title">{m.agent_access_clients_title()}</span>
		{#if !status || status.clients.length === 0}
			<p class="muted">{m.agent_access_no_clients()}</p>
		{:else}
			{#each status.clients as client (client.id)}
				<div class="section-group client">
					<div class="client-head">
						<strong>{client.name}</strong>
						<span class="muted">{m.agent_access_last_used({ when: formatTime(client.lastUsedAt) })}</span>
						<button type="button" class="ui-button ui-button-secondary" onclick={() => (revoking = client)}>{m.agent_access_revoke()}</button>
					</div>
					<fieldset disabled={agentAccessStore.busy}>
						<legend>{m.agent_access_permissions()}</legend>
						{#each AGENT_SCOPES as scope (scope)}
							<label class="check">
								<input
									type="checkbox"
									checked={client.scopes.includes(scope)}
									onchange={(event) => void agentAccessStore.updateClient(client.id, toggle(client.scopes, scope, event.currentTarget.checked), client.projects, client.allProjects)}
								/>
								{scopeLabels[scope]()}
							</label>
						{/each}
					</fieldset>
					<fieldset class="scope-choice" disabled={agentAccessStore.busy}>
						<legend>{m.agent_access_projects()}</legend>
						<label class="check">
							<input
								type="radio"
								name="agent-scope-{client.id}"
								checked={!client.allProjects}
								onchange={() => void agentAccessStore.updateClient(client.id, client.scopes, client.projects, false)}
							/>
							{m.agent_access_projects_selected()}
						</label>
						<label class="check">
							<input
								type="radio"
								name="agent-scope-{client.id}"
								checked={client.allProjects}
								onclick={(event) => {
									if (client.allProjects) return;
									// Il radio resta com'era finche' Maurizio non conferma.
									event.preventDefault();
									widening = client;
								}}
							/>
							{m.agent_access_projects_all()}
						</label>
					</fieldset>
					{#if client.allProjects}
						<p class="muted">{m.agent_access_projects_all_hint()}</p>
					{:else}
						<fieldset disabled={agentAccessStore.busy}>
							{#each projects as project (project.id)}
								<label class="check">
									<input
										type="checkbox"
										checked={client.projects.includes(project.id)}
										onchange={(event) => void agentAccessStore.updateClient(client.id, client.scopes, toggle(client.projects, project.id, event.currentTarget.checked), false)}
									/>
									{project.name}
								</label>
							{/each}
							{#each client.projects.filter((id) => !projects.some((project) => project.id === id)) as missing (missing)}
								<label class="check muted">
									<input type="checkbox" checked onchange={() => void agentAccessStore.updateClient(client.id, client.scopes, client.projects.filter((id) => id !== missing), false)} />
									{m.agent_access_project_closed({ project: projectName(missing) })}
								</label>
							{/each}
						</fieldset>
					{/if}
					<p class="muted">{m.agent_access_scope_answer_hint()}</p>
					<div class="credential">
						<span class="form-row-desc">{m.agent_access_credential_path()}</span>
						<code>{client.credentialPath}</code>
						<button type="button" class="ui-button ui-button-secondary" onclick={() => void copy(client.credentialPath)}>
							{copied === client.credentialPath ? m.agent_access_copied() : m.agent_access_copy_path()}
						</button>
					</div>
					<details class="setup">
						<summary>{m.agent_access_setup_title()}</summary>
						<p class="muted">{m.agent_access_setup_hint()}</p>
						<pre>{mcpConfig(client)}</pre>
						<button type="button" class="ui-button ui-button-secondary" onclick={() => void copy(mcpConfig(client))}>
							{copied === mcpConfig(client) ? m.agent_access_copied() : m.agent_access_setup_copy()}
						</button>
					</details>
				</div>
			{/each}
		{/if}
	</div>

	<div class="section-block">
		<span class="block-title">{m.agent_access_jobs_title()}</span>
		{#if agentAccessStore.jobs.length === 0}
			<p class="muted">{m.agent_access_jobs_empty()}</p>
		{:else}
			<ul class="section-group jobs">
				{#each agentAccessStore.jobs.slice(0, MAX_JOBS) as job (job.jobId)}
					{@const leader = agentControl.controllerOf(job.sessionId)}
					<li>
						<div class="job-row">
							<div class="form-row-copy">
								<span class="form-row-label">{job.title || job.projectName}</span>
								<span class="form-row-desc">
									{job.projectName} · {job.clientName} · {jobLabels[job.status]()} · {formatTime(job.createdAt)}
									{#if leader} · {m.agent_access_job_led_by({ client: leader.clientName })}
									{:else if agentControl.entry(job.sessionId)} · {m.agent_access_job_led_by_you()}{/if}
								</span>
							</div>
							{#if job.sessionId}
								<button type="button" class="ui-button ui-button-secondary" onclick={() => void openJob(job)}>{m.agent_access_job_open()}</button>
							{/if}
						</div>
						{#if receipt === job.jobId}
							<div class="receipt" role="status">
								<p class="muted">{m.agent_access_job_gone()}</p>
								<p>{job.summary || m.agent_access_job_no_summary()}</p>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	<div class="section-block">
		<span class="block-title">{m.agent_access_new_client()}</span>
		<div class="section-group client">
			<label class="field">
				<span class="form-row-label">{m.agent_access_client_name()}</span>
				<input class="ui-input" type="text" maxlength="64" bind:value={newName} placeholder="Hermes" />
			</label>
			<fieldset>
				<legend>{m.agent_access_permissions()}</legend>
				{#each AGENT_SCOPES as scope (scope)}
					<label class="check">
						<input type="checkbox" checked={newScopes.includes(scope)} onchange={(event) => (newScopes = toggle(newScopes, scope, event.currentTarget.checked))} />
						{scopeLabels[scope]()}
					</label>
				{/each}
			</fieldset>
			<fieldset class="scope-choice">
				<legend>{m.agent_access_projects()}</legend>
				<label class="check">
					<input type="radio" name="agent-scope-new" checked={!newAllProjects} onchange={() => (newAllProjects = false)} />
					{m.agent_access_projects_selected()}
				</label>
				<label class="check">
					<input type="radio" name="agent-scope-new" checked={newAllProjects} onchange={() => (newAllProjects = true)} />
					{m.agent_access_projects_all()}
				</label>
			</fieldset>
			{#if newAllProjects}
				<p class="muted">{m.agent_access_projects_all_hint()}</p>
			{:else}
				<fieldset>
					{#each projects as project (project.id)}
						<label class="check">
							<input type="checkbox" checked={newProjects.includes(project.id)} onchange={(event) => (newProjects = toggle(newProjects, project.id, event.currentTarget.checked))} />
							{project.name}
						</label>
					{:else}
						<span class="muted">{m.agent_access_no_projects()}</span>
					{/each}
				</fieldset>
			{/if}
			<button type="button" class="ui-button ui-button-primary" disabled={agentAccessStore.busy || !newName.trim()} onclick={() => void create()}>{m.agent_access_create()}</button>
			{#if created}
				<p class="created" role="status">{m.agent_access_created({ name: created.name, path: created.credentialPath })}</p>
			{/if}
		</div>
	</div>
</div>

<ConfirmDialog
	open={revoking !== null}
	title={m.agent_access_revoke_title({ name: revoking?.name ?? '' })}
	message={m.agent_access_revoke_message()}
	confirmLabel={m.agent_access_revoke()}
	tone="danger"
	onConfirm={() => {
		const target = revoking;
		revoking = null;
		if (target) void agentAccessStore.revokeClient(target.id);
	}}
	onCancel={() => (revoking = null)}
/>

<ConfirmDialog
	open={widening !== null}
	title={m.agent_access_widen_title({ name: widening?.name ?? '' })}
	message={m.agent_access_widen_message()}
	confirmLabel={m.agent_access_widen_confirm()}
	onConfirm={() => {
		const target = widening;
		widening = null;
		if (target) void agentAccessStore.updateClient(target.id, target.scopes, target.projects, true);
	}}
	onCancel={() => (widening = null)}
/>

<style>
	.settings-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-3) var(--space-4);
	}

	.section-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--line);
	}

	.section-header h4 {
		margin: 0;
		font-size: var(--text-base);
		font-weight: 600;
		color: var(--ink);
	}

	.intro,
	.muted {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.error {
		margin: 0;
		color: var(--danger, var(--warn));
		font-size: var(--text-caption);
	}

	.section-block {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.block-title {
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
	}

	.section-group {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		overflow: hidden;
	}

	.client {
		gap: var(--space-2);
		padding: var(--space-3);
		overflow: visible;
	}

	.client-head {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	.client-head strong {
		flex: 1;
		color: var(--ink);
	}

	fieldset {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-4);
		border: 0;
		padding: 0;
		margin: 0;
		min-width: 0;
	}

	legend {
		padding: 0 0 var(--space-1);
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.check {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		font-size: var(--text-label);
		color: var(--ink);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.credential {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.credential code {
		font-size: var(--text-caption);
		overflow-wrap: anywhere;
		user-select: all;
	}

	.setup summary {
		font-size: var(--text-label);
		color: var(--ink);
		cursor: pointer;
	}

	.setup pre {
		margin: var(--space-2) 0;
		padding: var(--space-2);
		overflow-x: auto;
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		font-size: var(--text-caption);
		user-select: all;
	}

	.jobs {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.jobs li + li {
		border-top: 1px solid var(--line);
	}

	.job-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
	}

	.job-row button {
		flex: none;
	}

	.receipt {
		padding: 0 var(--space-3) var(--space-3);
		font-size: var(--text-label);
		color: var(--ink);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.receipt p {
		margin: 0 0 var(--space-1);
	}

	.created {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink);
		overflow-wrap: anywhere;
	}

	.form-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-3);
	}

	.form-row-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.form-row-label {
		font-size: var(--text-label);
		font-weight: 500;
		color: var(--ink);
	}

	.form-row-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.form-row-control {
		flex-shrink: 0;
	}
</style>
