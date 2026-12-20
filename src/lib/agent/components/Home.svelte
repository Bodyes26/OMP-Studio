<script lang="ts">
	/**
	 * Card della Home per riprendere l'ultima sessione interrotta (RAM-026).
	 *
	 * Sta sopra i task in coda. Il clic emette solo l'evento per il guscio:
	 * non manda prompt, non riesegue la richiesta e non tocca il composer o la
	 * bozza in scrittura.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { IconChevronRight, IconHistory } from '#lib/icons.ts';
	import {
		dispatchResumeInterrupted,
		type InterruptedSessionInfo
	} from '../interruptedSession.ts';

	let { resume }: { resume: InterruptedSessionInfo } = $props();

	let lastClickAt = 0;

	function formatWhen(at: number | null): string {
		if (at === null || !Number.isFinite(at)) return '';
		const date = new Date(at);
		const now = new Date();
		const sameDay =
			date.getFullYear() === now.getFullYear() &&
			date.getMonth() === now.getMonth() &&
			date.getDate() === now.getDate();
		return sameDay
			? i18n.formatDate(at, { hour: '2-digit', minute: '2-digit' })
			: i18n.formatDate(at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
	}

	const title = $derived(
		resume.title?.trim() || resume.prompt.trim() || m.home_resume_untitled()
	);
	const when = $derived(formatWhen(resume.interruptedAt));
	const meta = $derived(
		when
			? m.home_resume_meta_time({ title, time: when })
			: m.home_resume_meta({ title })
	);

	function handleClick() {
		const now = Date.now();
		if (now - lastClickAt < 500) return;
		lastClickAt = now;
		dispatchResumeInterrupted({
			projectId: resume.projectId,
			laneId: resume.laneId,
			sessionId: resume.sessionId
		});
	}
</script>

<section class="home-resume" aria-label={m.home_resume_aria()}>
	<button
		type="button"
		class="home-resume-btn"
		aria-label={m.home_resume_resume_aria({ title })}
		onclick={handleClick}
	>
		<span class="home-resume-icon" aria-hidden="true"><IconHistory /></span>
		<span class="home-resume-text">
			<b>{m.home_resume_title()}</b>
			<small>{meta}</small>
		</span>
		<span class="home-resume-chevron" aria-hidden="true"><IconChevronRight /></span>
	</button>
</section>

<style>
	.home-resume {
		margin-top: var(--space-3);
		min-width: 0;
	}

	.home-resume-btn {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		min-width: 0;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.home-resume-btn:hover {
		background: var(--bg-hover);
		border-color: var(--line-strong);
	}

	.home-resume-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	.home-resume-icon,
	.home-resume-chevron {
		display: inline-flex;
		flex: none;
	}

	.home-resume-icon {
		color: var(--warn);
	}

	.home-resume-icon :global(svg),
	.home-resume-chevron :global(svg) {
		width: 16px;
		height: 16px;
	}

	.home-resume-chevron {
		margin-left: auto;
		color: var(--ink-faint);
	}

	.home-resume-text {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}

	.home-resume-text b {
		font-size: var(--text-label);
		font-weight: 550;
		color: var(--ink);
	}

	.home-resume-text small {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-caption);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}
</style>
