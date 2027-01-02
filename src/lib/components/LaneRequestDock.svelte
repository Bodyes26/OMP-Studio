<!--
  Richieste di un agente che aspettano un clic e che nessuna card della chat
  mostra (RAM-044). La card in trascrizione dipende dal nome del tool: se
  `corsia_proponi` o `corsia_revisione` partono da bash, da eval, da un
  subagente o da un omp nel terminale, la trascrizione non la disegna e
  l'agente resterebbe fermo in silenzio. Qui la stessa card compare sopra la
  conversazione, chat o terminale che sia, finche' la richiesta e' aperta.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { agentLanes } from '#lib/lanes/agentLanes.svelte.ts';
	import CorsiaProponi from '#lib/agent/tools/renderers/CorsiaProponi.svelte';
	import CorsiaRevisione from '#lib/agent/tools/renderers/CorsiaRevisione.svelte';

	let { projectId }: { projectId: string } = $props();

	const requests = $derived(agentLanes.looseRequests(projectId));
</script>

{#if requests.length > 0}
	<div class="request-dock" role="region" aria-label={m.lane_request_dock_aria()}>
		{#each requests as request (request.key)}
			<div class="request">
				{#if request.kind === 'proposal'}
					<CorsiaProponi
						name="corsia_proponi"
						args={{ motivo: request.proposal.motivo, obiettivo: request.proposal.obiettivo }}
						running
						toolCallId={request.key}
						docked
					/>
				{:else}
					<CorsiaRevisione
						name="corsia_revisione"
						args={{ prototipo: request.review.laneTitle }}
						running
						toolCallId={request.key}
						docked
					/>
				{/if}
			</div>
		{/each}
	</div>
{/if}

<style>
	.request-dock {
		position: absolute;
		inset: 0 0 auto;
		z-index: var(--z-sticky);
		max-height: 80%;
		overflow-y: auto;
		padding: var(--space-2) var(--space-3);
		/* Ai lati delle card la conversazione sotto resta cliccabile. */
		pointer-events: none;
	}

	.request {
		max-width: 760px;
		margin-inline: auto;
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		pointer-events: auto;
	}
</style>
