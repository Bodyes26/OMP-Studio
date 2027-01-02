<!-- Cos'e' la finestra Companion: tre usi e una miniatura che si illumina sulla parte descritta. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconListPlus, IconNetwork, IconPin, IconReply } from '#lib/icons.ts';
	import BrandMark from '#lib/ui/BrandMark.svelte';

	type Part = 'task' | 'reply' | 'watch';

	let active = $state<Part | null>(null);

	const USES = [
		{ part: 'task', icon: IconListPlus, title: m.stg_companion_task_title, detail: m.stg_companion_task_detail },
		{ part: 'reply', icon: IconReply, title: m.stg_companion_reply_title, detail: m.stg_companion_reply_detail },
		{ part: 'watch', icon: IconNetwork, title: m.stg_companion_watch_title, detail: m.stg_companion_watch_detail }
	] as const;

	const RAIL = [
		{ heading: m.stg_companion_mini_questions, tone: 'brand', project: m.stg_companion_mini_app, text: m.stg_companion_mini_publish_short },
		{ heading: m.stg_companion_mini_unread, tone: 'info', project: m.stg_companion_mini_docs, text: m.stg_companion_mini_links },
		{ heading: m.stg_companion_mini_running, tone: 'success', project: m.stg_companion_mini_site, text: m.stg_companion_mini_tests },
		{ heading: m.stg_companion_mini_queue, tone: 'warn', project: m.stg_companion_mini_site, text: m.stg_companion_mini_prices }
	] as const;
</script>

<div class="about">
	<div>
		<p class="lead">{m.stg_companion_intro()}</p>
		<ul>
			{#each USES as use (use.part)}
				<li onmouseenter={() => (active = use.part)} onmouseleave={() => (active = null)}>
					<span class="icon"><use.icon /></span>
					<div><strong>{use.title()}</strong><small>{use.detail()}</small></div>
				</li>
			{/each}
		</ul>
	</div>
	<div>
		<div class="mini" class:focusing={active} role="img" aria-label={m.stg_companion_mini_label()}>
			<div class="head"><span class="logo"><BrandMark /></span><IconPin /></div>
			<div class="body">
				<div class="left">
					<div class="part" class:on={active === 'task'}>
						<div>{m.stg_companion_mini_task()}</div>
						<div class="tools">
							<span class="tag"><i class="warn"></i>{m.stg_companion_mini_site()}</span>
							<span class="add">{m.stg_companion_mini_add()}</span>
						</div>
					</div>
					<div class="part" class:on={active === 'reply'}>
						<small>{m.stg_companion_mini_app()} · main</small>
						<div>{m.stg_companion_mini_question()}</div>
						<div class="option">{m.stg_companion_mini_publish()}</div>
						<div class="option">{m.stg_companion_mini_wait()}</div>
					</div>
				</div>
				<div class="part rail" class:on={active === 'watch'}>
					{#each RAIL as row (row.heading)}
						<small>{row.heading()}</small>
						<div class="line">
							<i class={row.tone}></i>
							<span><b>{row.project()}</b><em>{row.text()}</em></span>
						</div>
					{/each}
				</div>
			</div>
		</div>
		<p class="pin">
			{m.stg_companion_pin_before()}
			<span class="pin-icon"><IconPin /></span>
			{m.stg_companion_pin_after()}
		</p>
	</div>
</div>

<style>
	.about { display: grid; grid-template-columns: 1fr 1.16fr; gap: 28px; align-items: start; padding-top: 16px; }
	.lead { margin: 0 0 10px; font-size: var(--text-body); line-height: 1.55; }
	ul { margin: 0; padding: 0; list-style: none; }
	li { display: flex; gap: 11px; margin: 0 -8px; padding: 8px; border-radius: var(--radius-md); }
	li:hover { background: var(--bg-hover); }
	.icon { display: inline-flex; margin-top: 2px; color: var(--brand-ink); --icon-size: 16px; }
	li strong { display: block; font-size: var(--text-body); font-weight: 600; }
	li small { display: block; margin-top: 2px; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }

	.mini { padding: 0 9px 9px; border: 1px solid var(--line-strong); border-radius: var(--radius-lg); background: var(--bg-sunken); font-size: var(--text-group-label); line-height: 1.45; }
	.head { display: flex; align-items: center; justify-content: space-between; height: 26px; color: var(--ink-muted); --icon-size: 11px; }
	.logo { display: inline-flex; width: 13px; }
	.body { display: grid; grid-template-columns: 1.5fr 1fr; gap: 9px; }
	.left { display: grid; grid-template-rows: auto 1fr; gap: 8px; }
	.part { min-width: 0; padding: 8px 9px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-base); transition: opacity var(--dur-base), border-color var(--dur-base); }
	.rail { background: none; }
	.focusing .part { opacity: 0.35; }
	.focusing .part.on { border-color: var(--brand-ink); opacity: 1; }
	.mini small { display: block; margin-bottom: 4px; color: var(--ink-faint); }
	.tools { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 9px; }
	.tag { display: flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: var(--radius-sm); background: var(--bg-hover); }
	.add { padding: 3px 7px; border-radius: var(--radius-sm); background: var(--ink); color: var(--bg-base); font-weight: 550; }
	.option { margin-top: 5px; padding: 3px 7px; border: 1px solid var(--line); border-radius: var(--radius-sm); }
	.line { display: flex; gap: 6px; margin-bottom: 8px; }
	i { flex: none; width: 6px; height: 6px; border-radius: 50%; }
	.line i { margin-top: 4px; }
	.brand { background: var(--brand-ink); }
	.info { background: var(--ink-muted); }
	.success { background: var(--success); }
	.warn { background: var(--warn); }
	.line span { min-width: 0; }
	.line b, .line em { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.line em { color: var(--ink-muted); font-style: normal; }
	.pin { margin: 10px 0 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.pin-icon { display: inline-flex; vertical-align: -2px; --icon-size: 12px; }

	@media (max-width: 760px) {
		.about { grid-template-columns: 1fr; }
	}
	:global([data-animations='false']) .part { transition: none; }
</style>
