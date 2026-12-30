<!--
	Il ramo nella sua chat (RAM-029, RAM-032, RAM-042). La richiesta di unione
	resta nel blocco fino alla chiusura; il risultato si legge in main.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { AgentSession } from '../session.svelte';
	import { agentLanes } from '#lib/lanes/agentLanes.svelte.ts';
	import { branchDrafts } from '#lib/lanes/branchDrafts.svelte.ts';
	import { discardBranchDraft, projectNeedsGit } from '#lib/lanes/branchDraftLaunch.ts';
	import { laneLanding } from '#lib/lanes/laneLanding.svelte.ts';
	import { laneOrchestrator } from '#lib/lanes/laneOrchestrator.svelte.ts';
	import { isWaiting } from '#lib/lanes/unionRules.ts';
	import { unionText } from '#lib/lanes/unionText.ts';
	import { LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
	import { branchStore } from '#lib/stores/branches.svelte.ts';
	import { gitStateStore } from '#lib/stores/gitState.svelte.ts';
	import { laneStore } from '#lib/stores/lanes.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { MAIN_LANE_ID, type LaneId, type ProjectId } from '#lib/types/lanes.ts';
	import { useNotices } from '#lib/ui/notices.svelte.ts';
	import ChatAskBlock from './ChatAskBlock.svelte';

	let { session, visible, onRetry }: {
		session: AgentSession;
		visible: boolean;
		/** Rimanda il messaggio tornato nel composer. */
		onRetry: () => void;
	} = $props();

	const project = $derived(projectStore.projects.find((candidate) => candidate.id === session.projectKey) ?? null);
	const laneId = $derived((session.laneId ?? MAIN_LANE_ID) as LaneId);
	const isMain = $derived(laneId === MAIN_LANE_ID);
	const draft = $derived(project ? branchDrafts.get(project.id, laneId) : null);
	const noGit = $derived(Boolean(draft && project && projectNeedsGit(project)));
	const lane = $derived(project ? laneStore.lanesFor(project.id as ProjectId).find((candidate) => candidate.laneId === laneId) ?? null : null);
	const union = $derived(project ? laneLanding.unionFor(project.id, laneId) : null);
	const target = $derived(union?.target ?? lane?.targetBranch ?? 'main');
	const info = $derived(project && lane?.branch
		? branchStore.overviewFor(project)?.branches.find((branch) => branch.name === lane.branch) ?? null
		: null);
	const dirty = $derived(Boolean(lane?.workspacePath && gitStateStore.snapshotFor(
		lane.workspacePath, (project?.machineId ?? LOCAL_MACHINE) as MachineId)?.hasUncommitted));

	/** Finito di lavorare, niente in sospeso e qualcosa da unire. */
	const canAsk = $derived(
		!isMain && !draft && !union && lane?.kind === 'git' && lane.status !== 'integrating' && lane.status !== 'closed' &&
		(dirty || Boolean(info && !info.mergedIntoBase)) &&
		!session.isStreaming && !session.pendingUi && !session.inferredAttention && !session.backgroundPending &&
		!session.transcriptLoad && !session.queuedChips.length && !session.blockedQuotaState &&
		!session.plan.approvalOpen && !session.loop &&
		session.visibleEntries.some((entry) => entry.kind === 'assistant')
	);

	const reverts = $derived(project && isMain ? laneLanding.revertAsks(project.id) : []);

	useNotices(() => {
		if (!visible) return [];
		if (draft?.creating && !draft.consent) return [{ key: 'draft', tone: 'info', text: m.branch_draft_creating(), closable: false }];
		return [];
	});

	const remote = $derived(lane?.remoteUnion);
	const progress = $derived(union ?? (remote ? { ...remote, target } : null));
	const pending = $derived(progress && (isWaiting(progress.stage) || progress.stage === 'merging' ||
		progress.stage === 'closing' || progress.stage === 'resolving') ? progress : null);

	const review = () => { if (project) agentLanes.requestReview(project.id, laneId); };
	const reviewAction = $derived({ label: m.union_action_changes(), run: review });
	const cancelAction = $derived({ label: m.union_action_cancel(), run: () => laneLanding.cancel(session.projectKey, laneId) });

	async function unite(options: { force?: boolean; confirmed?: boolean } = {}) {
		if (project) await laneLanding.request(project, laneId, options);
	}

	async function openMain() {
		if (project) await laneOrchestrator.switchLane(project.id as ProjectId, MAIN_LANE_ID);
	}

	/** Un progetto senza Git non puo' avere rami: lo prepara l'agente di main. */
	async function prepareGit() {
		if (!project) return;
		const owner = project;
		await discardBranchDraft(owner);
		const main = laneOrchestrator.getOrCreateAgentSession(owner, laneOrchestrator.mainLaneRecord(owner));
		await main.ensureOpen(main.sessionId);
		await main.prompt(m.branch_draft_git_prompt(), [], 'followUp', { skipEditorContext: true });
	}
</script>

{#if noGit}
	<ChatAskBlock title={m.branch_draft_git_title()} text={m.branch_draft_git_text()}
		primary={{ label: m.branch_draft_git_action(), run: prepareGit }} />
{:else if draft?.consent}
	{@const consent = draft.consent}
	<ChatAskBlock title={m.branch_draft_files_title()} text={m.branch_draft_files_text({ files: consent.files.join(', ') })}
		primary={{ label: m.branch_draft_files_copy(), run: () => consent.answer(true) }}
		secondary={[{ label: m.branch_draft_files_skip(), run: () => consent.answer(false) }]} />
{:else if draft?.error}
	<ChatAskBlock title={m.branch_draft_failed_title()} text={m.branch_draft_failed_text({ reason: draft.error })}
		primary={{ label: m.union_action_retry(), run: onRetry }} />
{:else if union?.stage === 'main_question'}
	<ChatAskBlock title={m.union_main_question_title({ target })} text={m.union_main_question_text({ target })}
		primary={{ label: m.union_action_answer_main({ target }), run: openMain }}
		secondary={[{ label: m.union_action_now(), run: () => unite({ force: true }) }, cancelAction]} />
{:else if union?.stage === 'resolved'}
	<ChatAskBlock title={m.union_resolved_title({ target })} text={union.error ?? m.union_resolved_text({ target })}
		primary={{ label: m.union_action_consult({ target }), run: () => laneLanding.consultMain(session.projectKey, laneId) }}
		secondary={[{ label: m.union_action_as_is(), run: () => unite({ confirmed: true }) }, reviewAction]} />
{:else if union?.stage === 'tests_failing'}
	<ChatAskBlock title={m.union_tests_title()} text={union.testDetail || m.union_tests_text()}
		primary={{ label: m.union_action_fix(), run: () => laneLanding.fixTests(session.projectKey, laneId) }}
		secondary={[{ label: m.union_action_anyway(), run: () => unite({ confirmed: true }) }, cancelAction]} />
{:else if union?.stage === 'consulting'}
	<ChatAskBlock title={m.union_consulting({ target })} text={m.union_consulting_text({ target })}
		primary={{ label: m.union_action_go_main({ target }), run: openMain }}
		secondary={[{ label: m.union_action_as_is(), run: () => unite({ confirmed: true }) }, cancelAction]} />
{:else if union?.stage === 'failed'}
	<ChatAskBlock title={m.union_failed_title()} text={union.error ?? undefined}
		primary={{ label: m.union_action_retry(), run: () => unite({ confirmed: union.confirmed }) }}
		secondary={[reviewAction, cancelAction]} />
{:else if pending || canAsk || (!isMain && lane?.status === 'integrating')}
	{@const locked = !!pending || lane?.status === 'integrating'}
	<ChatAskBlock title={pending ? unionText(pending) : locked ? m.union_merging({ target }) : m.union_ask_title({ target })}
		primary={{ label: m.union_action_merge({ target }), busyLabel: locked ? undefined : m.union_merging({ target }), disabled: locked, run: () => unite() }}
		secondary={union && isWaiting(union.stage) ? [reviewAction, cancelAction] :
			remote?.stage === 'main_question' ? [{ label: m.union_action_answer_main({ target }), run: openMain }] :
			pending?.stage === 'closing' ? [] : [reviewAction]} />
{/if}

{#each reverts as record (record.id)}
	<ChatAskBlock title={m.union_revert_title({ target: record.targetBranch })} text={m.union_revert_text({ branch: record.branch })}
		primary={{ label: m.union_revert_action(), run: () => laneLanding.undo(record.id, true) }}
		secondary={[{ label: m.union_revert_keep(), run: () => laneLanding.dismissRevert(record.id) }]} />
{/each}
