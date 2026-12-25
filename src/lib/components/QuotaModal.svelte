<script module lang="ts">
	export type { ProviderHost } from '#lib/stores/quota.svelte.ts';

	// Task programmati dei progetti aperti: il popover dice quanti aspettano
	// il reset di ciascun provider (Gate R35).
	const scheduledTasks = $derived(
		projectStore.projects.flatMap((project) =>
			project.canonicalProjectPath ? taskStore.tasksFor(project.canonicalProjectPath) : []
		)
	);
</script>

<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { rvLift } from '#lib/agent/motion.ts';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import type { ProviderHost, QuotaLimit, QuotaReport } from '#lib/stores/quota.svelte.ts';
	import { providersMatch } from '#lib/quota/providers.ts';
	import { reportIndexForHost } from '#lib/quota/accountHosts.ts';
	import { activeQuotaStore } from '#lib/stores/activeQuota.svelte.ts';
	// Quote della macchina che esegue il progetto attivo (R-MI-06).
	const quotaStore = $derived(activeQuotaStore.store);
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import QuotaLimitRow from './quota/QuotaLimitRow.svelte';
	import ProviderLogo from './models/ProviderLogo.svelte';
	import UsageResetCard from './quota/UsageResetCard.svelte';
	import { formatResetSettingKey, type AccountResetSummary, type ResetPromptCandidate } from '#lib/quota/usageResets.ts';
	import { limitTone, dedupeSharedLimits } from '#lib/quota/resolve.ts';
	import { IconRefresh, IconClose, IconWarning, IconSchedule, IconSparkles } from '#lib/icons.ts';
	import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
	import { taskStore } from '#lib/stores/tasks.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import Dialog from '#lib/ui/Dialog.svelte';
	import type TerminalSurface from '#lib/terminal/Terminal.svelte';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import type { SettingsSection } from '#lib/stores/settings.svelte.ts';

	let {
		open = false,
		anchor = null,
		onClose,
		guiHosts = [],
		onOpenSettings
	} = $props<{
		open?: boolean;
		anchor?: HTMLElement | null;
		onClose?: () => void;
		guiHosts?: ProviderHost[];
		onOpenSettings?: (section?: SettingsSection) => void;
	}>();

	let popoverEl = $state<HTMLDivElement | null>(null);
	let previousFocus: HTMLElement | null = null;
	let now = $state(Date.now());
	let manualRedeemSummary = $state<AccountResetSummary | null>(null);
	let loginTarget = $state<string | null>(null);
	// Il terminale porta con se' xterm: lo si carica solo quando serve il login,
	// cosi' il popover delle quote non lo mette nel bundle d'avvio.
	let TerminalComponent = $state<typeof TerminalSurface | null>(null);
	$effect(() => {
		if (!loginTarget || TerminalComponent) return;
		void import('#lib/terminal/Terminal.svelte').then((module) => {
			TerminalComponent = module.default;
		});
	});

	async function closeLogin() {
		const provider = loginTarget;
		loginTarget = null;
		await Promise.all([
			quotaStore.refresh(true),
			modelSettingsStore.loadAccounts(),
			modelSettingsStore.loadProviders()
		]);
		if (provider) {
			await modelSettingsStore.checkProviderAuthentication(provider);
			try { await modelSettingsStore.refreshCatalog(provider); } catch {}
		}
	}

	/* Preferenze colore semaforo del popover quote */
	const popover = $derived(settingsStore.appearance.quotaPopover);

	/* Host GUI e host noti allo store: usati per l'etichetta "In uso da" */
	const allHosts = $derived([...guiHosts, ...quotaStore.providerHosts]);

	/* Progetti in uso per ciascun account: con piu' account sullo stesso provider
	   conta il pin che omp ha registrato per la sessione, non il solo provider. */
	const hostLabelsByReport = $derived.by(() => {
		const reports = quotaStore.reports;
		const labels = new Map<QuotaReport, string[]>();
		for (const host of allHosts) {
			const label = host.project || host.host;
			if (!label) continue;
			const index = reportIndexForHost(host, reports, quotaStore.reportPinHashes);
			if (index === undefined) continue;
			const list = labels.get(reports[index]) ?? [];
			if (!list.includes(label)) list.push(label);
			labels.set(reports[index], list);
		}
		return labels;
	});

	/* Il provider del modello in uso (quello della chip) va in cima: e' la quota
	   che si cerca aprendo il popover. Dentro il gruppo, prima l'account che la
	   chip ha risolto. Sort stabile: il resto mantiene l'ordine di OMP. */
	const sortedReports = $derived.by(() => {
		const provider = activeQuotaStore.activeProvider;
		if (!provider) return quotaStore.reports;
		const pin = activeQuotaStore.activeCredentialPin;
		const pinned = pin ? quotaStore.findReportByPin(provider, pin) : undefined;
		const email = activeQuotaStore.info.accountEmail;
		const isActiveAccount = (report: QuotaReport) =>
			pinned ? report === pinned : Boolean(email) && report.metadata?.email === email;
		const rank = (report: QuotaReport) =>
			!providersMatch(report.provider, provider) ? 2 : isActiveAccount(report) ? 0 : 1;
		return [...quotaStore.reports].sort((a, b) => rank(a) - rank(b));
	});

	const autoResetCandidate = $derived(
		quotaStore.activeResetCandidate({
			activeProvider: activeQuotaStore.activeProvider,
			activeAccountEmail: activeQuotaStore.info.accountEmail
		})
	);

	const popoverResetCandidate = $derived.by<ResetPromptCandidate | null>(() => {
		if (manualRedeemSummary) {
			return {
				episodeKey: `manual:${manualRedeemSummary.accountKey}`,
				reason: manualRedeemSummary.isRateLimited ? 'rate_limited' : 'expiring',
				summary: manualRedeemSummary,
				window: manualRedeemSummary.window,
				settingKey: formatResetSettingKey(manualRedeemSummary.provider, manualRedeemSummary.window),
				mode: 'prompt',
				willBeLostWithoutManualRedeem: false
			};
		}
		return autoResetCandidate;
	});

	function formatAge(ts: number | undefined) {
		if (!ts) return '';
		const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
		if (diffSec < 10) return m.quota_time_now();
		if (diffSec < 60) return m.quota_time_seconds_ago({ sec: diffSec });
		const diffMin = Math.floor(diffSec / 60);
		if (diffMin < 60) return m.quota_time_minutes_ago({ min: diffMin });
		const diffHours = Math.floor(diffMin / 60);
		return m.quota_time_hours_ago({ hours: diffHours });
	}

	function formatReset(resetsAt: number | undefined) {
		if (!resetsAt) return '';
		const diffMs = resetsAt - now;
		if (diffMs <= 0) return m.quota_reset_now();
		const diffSec = Math.floor(diffMs / 1000);
		if (diffSec < 60) return m.quota_reset_in_seconds({ sec: diffSec });
		const diffMin = Math.floor(diffSec / 60);
		if (diffMin < 60) return m.quota_reset_in_minutes({ min: diffMin });
		const diffHours = Math.floor(diffMin / 60);
		const remMin = diffMin % 60;
		if (diffHours < 24) {
			return remMin > 0 ? m.quota_reset_in_hours({ hours: diffHours, min: remMin }) : m.l10n_state_quota_reset_hours({ hours: diffHours });
		}
		const diffDays = Math.floor(diffHours / 24);
		const remHours = diffHours % 24;
		return remHours > 0 ? m.quota_reset_in_days({ days: diffDays, hours: remHours }) : m.l10n_state_quota_reset_days({ days: diffDays });
	}

	$effect(() => {
		if (open) {
			void quotaStore.refresh(false);
			now = Date.now();
			const timer = setInterval(() => {
				now = Date.now();
			}, 10000);
			return () => {
				clearInterval(timer);
			};
		} else {
			manualRedeemSummary = null;
			quotaStore.clearLastRedeemOutcome();
		}
	});

	// Memorizza il focus precedente all'apertura per ripristino esplicito
	$effect(() => {
		if (open) {
			previousFocus = (document.activeElement as HTMLElement) || anchor || null;
		} else {
			previousFocus = null;
		}
	});

	// Fallback di posizionamento in alto a destra quando anchor non e' fornito
	$effect(() => {
		if (open && popoverEl && !anchor) {
			popoverEl.style.top = '48px';
			popoverEl.style.right = 'var(--space-3)';
			popoverEl.style.left = 'auto';
			popoverEl.style.bottom = 'auto';
		}
	});

	function restoreFocus() {
		if (anchor?.isConnected) {
			anchor.focus();
		} else if (previousFocus?.isConnected) {
			previousFocus.focus();
		}
	}

	function handleExplicitClose() {
		onClose?.();
		restoreFocus();
	}

	// Chiusura al click esterno (fase di cattura): non ruba il fuoco al target cliccato
	$effect(() => {
		if (!open || loginTarget) return;

		const handlePointerDown = (e: PointerEvent) => {
			const target = e.target as Node | null;
			if (!target || !popoverEl) return;
			if (popoverEl.contains(target) || (anchor && anchor.contains(target))) {
				return;
			}
			onClose?.();
		};

		document.addEventListener('pointerdown', handlePointerDown, true);
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown, true);
		};
	});

	function handlePopoverKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			handleExplicitClose();
			return;
		}
		// Tab esce liberamente: gestito da handleFocusOut
	}

	function handleWindowKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape' && open && !loginTarget) {
			const t = e.target as HTMLElement | null;
			if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
				return;
			}
			e.stopPropagation();
			handleExplicitClose();
		}
	}

	function handleFocusOut(e: FocusEvent) {
		if (loginTarget) return;
		const related = e.relatedTarget as Node | null;
		// Senza destinazione il fuoco non e' uscito con Tab: Aggiorna si
		// disabilita appena parte il refresh e il browser gli toglie il fuoco.
		// Chiudere qui faceva sparire il popover al click.
		if (!related) return;
		if (!popoverEl?.contains(related) && !(anchor && anchor.contains(related))) {
			// Uscita naturale del Tab: chiude senza ripristinare il fuoco sull'ancora
			onClose?.();
		}
	}
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

{#if open && !loginTarget}
	<div
		bind:this={popoverEl}
		class="popover"
		class:quota-semantic={popover.semanticColors}
		role="dialog"
		tabindex="-1"
		aria-label={m.l10n_cmp_quota_dialog_aria()}
		popover="manual"
		use:anchoredPopover={{
			anchor,
			placement: 'bottom-end',
			offset: 8,
			motion: false
		}}
		transition:rvLift={{ blur: 3 }}
		style="--dur: var(--dur-menu); --blur: 3px;"
		onkeydown={handlePopoverKeyDown}
		onfocusout={handleFocusOut}
	>
		<div class="header">
			<div class="title-group">
				<h3 class="header-title">{m.quota_heading()}</h3>
				{#if quotaStore.rawJson?.generatedAt}
					<span class="freshness" title={i18n.formatDate(quotaStore.rawJson.generatedAt, { dateStyle: 'short', timeStyle: 'medium' })}>
						{quotaStore.loading ? m.quota_updating() : m.quota_updated_age({ age: formatAge(quotaStore.rawJson.generatedAt) })}
					</span>
				{/if}
			</div>
			<div class="actions">
				<Tooltip text={m.quota_force_refresh()} placement="bottom" offset={4}>
					<button
						class="icon-btn refresh-btn"
						onclick={() => void quotaStore.refresh(true)}
						aria-label={m.ui_quotamodal_aggiorna_dati_utilizzo_api_6f79()}
						disabled={quotaStore.loading}
						aria-busy={quotaStore.loading}
					>
						{#if quotaStore.loading}
							<StatusMark status="running" active={open} visible={open} />
						{:else}
							<span class="refresh-icon"><IconRefresh /></span>
						{/if}
					</button>
				</Tooltip>
				<button class="close-btn" onclick={handleExplicitClose} aria-label={m.quota_close()}><IconClose /></button>
			</div>
		</div>

		<div class="content">
			{#if quotaStore.status === 'offline'}
				<div class="quota-alert offline" role="alert">
					<div class="alert-icon" aria-hidden="true">
						<IconWarning />
					</div>
					<div class="alert-body">
						<strong class="alert-title">{m.quota_unreachable_title()}</strong>
						<p class="alert-desc">{m.quota_unreachable_desc()}</p>
						{#if quotaStore.error}
							<div class="error-detail" title={quotaStore.error}>{quotaStore.error}</div>
						{/if}
					</div>
					<button
						type="button"
						class="ui-button ui-button-secondary action-btn"
						onclick={() => void quotaStore.refresh(true)}
						disabled={quotaStore.loading}
					>
						{quotaStore.loading ? m.page_omp_update_status_checking() : m.quota_retry()}
					</button>
				</div>
			{/if}

			{#if quotaStore.status === 'unconfigured'}
				<div class="quota-alert unconfigured">
					<div class="alert-icon" aria-hidden="true"><IconWarning /></div>
					<div class="alert-body">
						<strong class="alert-title">{m.quota_unconfigured_title()}</strong>
						<p class="alert-desc">{m.quota_unconfigured_desc()}</p>
					</div>
					{#if onOpenSettings}
						<button
							type="button"
							class="ui-button ui-button-primary action-btn"
							onclick={() => { handleExplicitClose(); onOpenSettings('models'); }}
						>
							{m.quota_configure()}
						</button>
					{/if}
				</div>
			{/if}

			{#if quotaStore.disabledCredentials.length > 0}
				<div class="disabled-creds-card">
					<div class="disabled-header">
						<span class="warning-icon" aria-hidden="true"><IconWarning /></span>
						<span class="disabled-title">{m.l10n_cmp_quota_disabled_credentials({ count: quotaStore.disabledCredentials.length })}</span>
					</div>
					<div class="disabled-list">
						{#each quotaStore.disabledCredentials as cred (cred.id)}
							<div class="disabled-row">
								<div class="cred-info">
									<strong class="cred-provider">{cred.provider}</strong>
									{#if cred.email}
										<span class="cred-email">· {cred.email}</span>
									{/if}
								</div>
								<div class="cred-cause" title={cred.cause}>{cred.cause}</div>
								<button
									type="button"
									class="ui-button ui-button-secondary cred-login"
									onclick={() => { loginTarget = cred.provider; }}
								>
									{m.ui_providerstab_accedi_di_nuovo_5726()}
								</button>
							</div>
						{/each}
					</div>
				</div>
			{/if}

			{#if popoverResetCandidate}
				<UsageResetCard
					candidate={popoverResetCandidate}
					{now}
					startConfirming={manualRedeemSummary !== null}
					redeeming={quotaStore.redeemingTarget !== null}
					outcome={quotaStore.lastRedeemOutcome}
					onConfirm={async (target) => {
						const res = await quotaStore.redeemReset(target);
						if (res.ok) {
							manualRedeemSummary = null;
						}
					}}
					onDismiss={() => {
						if (manualRedeemSummary) {
							manualRedeemSummary = null;
						} else if (popoverResetCandidate) {
							quotaStore.dismissResetEpisode(popoverResetCandidate.episodeKey);
						}
						quotaStore.clearLastRedeemOutcome();
					}}
				/>
			{/if}

			{#if quotaStore.loading && !quotaStore.rawJson}
				<div class="loading-state">
					<StatusMark status="running" />
					<span>{m.quota_querying()}</span>
				</div>
			{:else if quotaStore.reports && quotaStore.reports.length > 0}
				<div class="reports-container">
					<!-- Senza chiave: OMP restituisce un report per account, quindi lo
					     stesso provider compare piu' volte (es. due account Codex) e una
					     chiave sul provider manderebbe in errore il blocco. -->
					{#each sortedReports as report}
						{#if report.limits && report.limits.length > 0}
							{@const projectLabels = hostLabelsByReport.get(report) ?? []}
							{@const waitingHere = scheduleStore.waitingSummary(scheduledTasks, (provider) => providersMatch(provider, report.provider))}
							{@const resetSummary = quotaStore.findResetSummary(report)}
							<div class="provider-section">
								<h4>
									<span class="provider-heading">
										<ProviderLogo provider={report.provider} size={15} />
										<span>{report.provider}</span>
									</span>
									{#if report.metadata?.email}
										<span class="meta">{report.metadata.email}</span>
									{/if}
								</h4>
								{#if projectLabels.length > 0}
									<div class="host-usage">{m.l10n_cmp_quota_in_use_by({ projects: projectLabels.join(', ') })}</div>
								{/if}
								{#each dedupeSharedLimits(report.limits) as limit, limitIndex}
									{@const rawUsed = typeof limit.amount?.usedFraction === 'number' ? limit.amount.usedFraction : null}
									{@const rawRem = typeof limit.amount?.remainingFraction === 'number' ? limit.amount.remainingFraction : null}
									{@const usedFrac = Math.max(0, Math.min(1, rawUsed ?? (rawRem !== null ? 1 - rawRem : 0)))}
									{@const remainingFrac = Math.max(0, Math.min(1, rawRem ?? (1 - usedFrac)))}
									{@const remainingPercent = Math.round(remainingFrac * 100)}
									{@const resetsAt = limit.window?.resetsAt ?? limit.resetsAt}
									{@const resetCountdown = formatReset(resetsAt)}
									{@const resetExact = resetsAt ? i18n.formatDate(resetsAt, { dateStyle: 'short', timeStyle: 'medium' }) : ''}
									{@const isBalance = rawUsed === null && rawRem === null && typeof limit.amount?.remaining === 'number'}
									{@const valueText =
										isBalance
											? `${Number(limit.amount?.remaining).toLocaleString(undefined, { maximumFractionDigits: 2 })}${limit.amount?.unit === 'usd' ? ' $' : limit.amount?.unit ? ` ${limit.amount.unit}` : ''}`
											: limit.amount?.unit === 'usd' && typeof limit.amount?.remaining === 'number' && typeof limit.amount?.limit === 'number'
												? `${remainingPercent}% ($${limit.amount.remaining.toFixed(2)} / $${limit.amount.limit.toFixed(2)})`
												: limit.amount?.unit === 'usd' && typeof limit.amount?.remaining === 'number'
													? `${remainingPercent}% ($${limit.amount.remaining.toFixed(2)})`
													: `${remainingPercent}%`}
									<QuotaLimitRow
										label={limit.label}
										{remainingPercent}
										tone={limitTone(remainingPercent, limit.status)}
										{resetCountdown}
										{resetExact}
										{valueText}
										plain={isBalance}
										delayIndex={limitIndex}
									/>
								{/each}
								{#if resetSummary && resetSummary.bankedCount > 0}
									{@const expCountdown = formatReset(resetSummary.soonestExpiryMs)}
									{@const expExact = resetSummary.soonestExpiryMs
										? i18n.formatDate(resetSummary.soonestExpiryMs, { dateStyle: 'short', timeStyle: 'short' })
										: ''}
									<div
										class="saved-resets-row"
										class:expiring-soon={resetSummary.expiryTier === 'soon'}
										class:expiring-imminent={resetSummary.expiryTier === 'imminent'}
									>
										<div class="saved-resets-main">
											<span class="saved-resets-icon" aria-hidden="true">
												{#if resetSummary.expiryTier === 'imminent' || resetSummary.expiryTier === 'soon'}
													<IconWarning />
												{:else}
													<IconSparkles />
												{/if}
											</span>
											<span class="saved-resets-count">
												{m.quota_reset_saved_count({ count: resetSummary.bankedCount })}
											</span>
											{#if resetSummary.redeemableCount !== resetSummary.bankedCount}
												<span class="saved-resets-sub">
													· {m.quota_reset_usable_now({ count: resetSummary.redeemableCount })}
												</span>
											{/if}
											{#if resetSummary.expiryTier === 'imminent'}
												<span class="expiry-badge imminent">{m.quota_reset_expiring_imminent_badge()}</span>
											{:else if resetSummary.expiryTier === 'soon'}
												<span class="expiry-badge soon">{m.quota_reset_expiring_soon_badge()}</span>
											{/if}
											{#if resetSummary.canRedeemNow}
												<button
													type="button"
													class="ui-button ui-button-secondary redeem-open-btn"
													onclick={() => {
														quotaStore.clearLastRedeemOutcome();
														manualRedeemSummary = resetSummary;
													}}
												>
													{m.quota_reset_use_btn()}
												</button>
											{/if}
										</div>
										<div class="saved-resets-meta">
											{#if expCountdown}
												<span title={expExact || undefined}>
													{m.quota_reset_expires_in({ when: expCountdown })}{expExact ? ` (${expExact})` : ''}
												</span>
											{/if}
											{#if resetSummary.autoRedeemByWindow}
												{@const win = resetSummary.window}
												{@const winMode = win ? resetSummary.autoRedeemByWindow[win] : undefined}
												{@const allYes = Object.values(resetSummary.autoRedeemByWindow).every((v) => v === 'yes')}
												{@const allNo = Object.values(resetSummary.autoRedeemByWindow).every((v) => v === 'no')}
												{#if allYes}
													<span>· {m.quota_reset_auto_redeem_yes()}</span>
												{:else if allNo}
													<span>· {m.quota_reset_auto_redeem_no()}</span>
												{:else if win && winMode === 'yes'}
													<span>· {m.quota_reset_auto_redeem_window_yes({ window: win })}</span>
												{:else if win && winMode === 'no'}
													<span>· {m.quota_reset_auto_redeem_window_no({ window: win })}</span>
												{:else if !win}
													{#each Object.entries(resetSummary.autoRedeemByWindow) as [w, mode]}
														{#if mode === 'yes'}
															<span>· {m.quota_reset_auto_redeem_window_yes({ window: w })}</span>
														{:else if mode === 'no'}
															<span>· {m.quota_reset_auto_redeem_window_no({ window: w })}</span>
														{/if}
													{/each}
												{:else if resetSummary.autoRedeem === 'yes'}
													<span>· {m.quota_reset_auto_redeem_yes()}</span>
												{:else if resetSummary.autoRedeem === 'no'}
													<span>· {m.quota_reset_auto_redeem_no()}</span>
												{/if}
											{:else if resetSummary.autoRedeem === 'yes'}
												<span>· {m.quota_reset_auto_redeem_yes()}</span>
											{:else if resetSummary.autoRedeem === 'no'}
												<span>· {m.quota_reset_auto_redeem_no()}</span>
											{/if}
											{#if resetSummary.redeemableCount === 0 && resetSummary.unavailableReason}
												<span>
													· {resetSummary.unavailableReason === 'not_at_wall'
														? m.quota_reset_unavailable_not_at_wall()
														: m.quota_reset_unavailable_generic({ reason: resetSummary.unavailableReason })}
												</span>
											{/if}
										</div>
									</div>
								{/if}
								{#if waitingHere.count > 0}
									<div class="schedule-waiting">
										<IconSchedule aria-hidden="true" />
										{m.schedule_quota_popover_waiting({ count: waitingHere.count })}
									</div>
								{/if}
							</div>
						{/if}
					{/each}
				</div>
			{:else if quotaStore.status !== 'offline' && quotaStore.status !== 'unconfigured'}
				<div class="msg">{m.quota_no_data()}</div>
			{/if}
		</div>
	</div>
{/if}

<Dialog
	open={loginTarget !== null}
	title={loginTarget ? m.ui_providerstab_login_dialog_title({ value1: loginTarget }) : ''}
	onClose={() => void closeLogin()}
	size="wide"
>
	{#snippet body()}
		{#if loginTarget}
			<p class="login-dialog-hint">{m.ui_providerstab_login_dialog_hint()}</p>
			<div class="login-terminal">
				{#if TerminalComponent}
					{#key loginTarget}
						<TerminalComponent cwd={''} launchArgs={['login', loginTarget]} />
					{/key}
				{/if}
			</div>
		{/if}
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-primary" onclick={() => void closeLogin()}>
			{m.common_close()}
		</button>
	{/snippet}
</Dialog>

<style>
	.cred-login {
		align-self: flex-start;
		margin-top: var(--space-1);
	}

	.login-dialog-hint {
		margin: 0;
		font-size: var(--text-body);
		color: var(--ink-muted);
		line-height: 1.45;
	}

	.login-terminal {
		position: relative;
		height: 420px;
		min-height: 320px;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		overflow: hidden;
	}

	.schedule-waiting {
		display: flex;
		align-items: center;
		gap: 5px;
		margin-top: 4px;
		font-size: var(--text-xs);
		color: var(--ink-muted);
		--icon-size: 12px;
	}

	.popover {
		position: fixed;
		top: 48px;
		right: var(--space-3);
		width: 380px;
		max-height: calc(100vh - 80px);
		background: var(--bg-overlay);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		z-index: var(--z-overlay);
		display: flex;
		flex-direction: column;
		color: var(--ink);
		overflow: hidden;
	}

	.header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--space-3) var(--space-4);
		border-bottom: 1px solid var(--line);
	}

	.title-group {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.header-title {
		margin: 0;
		font-family: var(--font-ui);
		font-size: var(--text-title);
		font-weight: 550;
		line-height: 1.3;
		text-wrap: balance;
		color: var(--ink);
	}

	.freshness {
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}

	.actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.icon-btn, .close-btn {
		background: transparent;
		border: none;
		color: var(--ink-faint);
		cursor: pointer;
		font-size: var(--text-lg);
		padding: 4px;
		border-radius: var(--radius-md);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		line-height: 1;
		transition: color var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out);
	}

	.icon-btn:disabled, .close-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.close-btn {
		font-size: var(--text-xl);
	}

	.icon-btn:hover, .close-btn:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}

	.refresh-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		line-height: 1;
	}


	.loading-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-3);
		padding: var(--space-6) 0;
		color: var(--ink-muted);
		font-size: var(--text-sm);
	}

	.content {
		flex: 0 1 auto;
		min-height: 0;
		padding: var(--space-4);
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.msg {
		color: var(--ink-faint);
		font-size: var(--text-sm);
		text-align: center;
	}

	.quota-alert {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		padding: var(--space-3);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
	}

	.quota-alert.offline {
		background: var(--bg-sunken);
		border-color: var(--line);
	}

	.quota-alert.unconfigured {
		border-color: var(--line-strong);
	}

	.alert-icon {
		font-size: 16px;
		color: var(--warn);
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		margin-top: 1px;
	}

	.alert-body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.alert-title {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--ink);
	}

	.quota-alert.offline .alert-title {
		color: var(--warn);
	}

	.alert-desc {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.error-detail {
		font-size: var(--text-xs);
		font-family: var(--font-mono);
		color: var(--ink-faint);
		margin-top: 4px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.action-btn {
		font-size: var(--text-xs);
		flex-shrink: 0;
		align-self: center;
	}

	.disabled-creds-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
	}

	.disabled-header {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.warning-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--warn);
		--icon-size: 14px;
		flex-shrink: 0;
	}

	.disabled-title {
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--ink);
	}

	.disabled-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin-top: 2px;
	}

	.disabled-row {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: var(--text-xs);
		border-bottom: 1px solid var(--line);
		padding-bottom: 4px;
	}

	.disabled-row:last-child {
		border-bottom: none;
		padding-bottom: 0;
	}

	.cred-info {
		display: flex;
		align-items: baseline;
		gap: 4px;
	}

	.cred-provider {
		color: var(--ink);
	}

	.cred-email {
		color: var(--ink-faint);
	}

	.cred-cause {
		color: var(--ink-muted);
		font-size: 11px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.reports-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.provider-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.provider-section + .provider-section {
		border-top: 1px solid var(--line);
		padding-top: var(--space-3);
	}

	h4 {
		margin: 0;
		font-family: var(--font-ui);
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
		display: flex;
		justify-content: space-between;
		align-items: baseline;
	}

	.provider-heading {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.meta {
		font-size: var(--text-caption);
		font-weight: 400;
		color: var(--ink-faint);
	}

	.host-usage {
		margin-top: calc(-1 * var(--space-1));
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.saved-resets-row {
		display: flex;
		flex-direction: column;
		gap: 3px;
		margin-top: 2px;
		padding: 6px 8px;
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		font-size: var(--text-xs);
	}

	.saved-resets-row.expiring-soon {
		border-color: color-mix(in oklch, var(--warn) 45%, var(--line));
		background: color-mix(in oklch, var(--warn) 8%, var(--bg-sunken));
	}

	.saved-resets-row.expiring-imminent {
		border-color: color-mix(in oklch, var(--danger) 50%, var(--line));
		background: color-mix(in oklch, var(--danger) 10%, var(--bg-sunken));
	}

	.saved-resets-main {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}

	.saved-resets-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--brand-ink);
		--icon-size: 13px;
	}

	.saved-resets-row.expiring-soon .saved-resets-icon {
		color: var(--warn);
	}

	.saved-resets-row.expiring-imminent .saved-resets-icon {
		color: var(--danger);
	}

	.saved-resets-count {
		font-weight: 600;
		color: var(--ink);
	}

	.saved-resets-sub {
		color: var(--ink-muted);
	}

	.expiry-badge {
		font-size: 10.5px;
		font-weight: 600;
		padding: 1px 6px;
		border-radius: var(--radius-full);
		line-height: 1.3;
	}

	.expiry-badge.soon {
		background: color-mix(in oklch, var(--warn) 18%, transparent);
		color: var(--warn);
	}

	.expiry-badge.imminent {
		background: color-mix(in oklch, var(--danger) 20%, transparent);
		color: var(--danger);
	}

	.redeem-open-btn {
		margin-left: auto;
		font-size: 11px;
		padding: 2px 8px;
		height: 22px;
	}

	.saved-resets-meta {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-wrap: wrap;
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}
</style>
