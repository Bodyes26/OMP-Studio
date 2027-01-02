import type { Component } from 'svelte';
import { m } from '#lib/paraglide/messages.js';
import {
	IconRoles, IconPlug, IconGift, IconSampling, IconPalette, IconBell, IconCaptureArea, IconComment,
	IconSparkles, IconCommand, IconLightbulb, IconTasks, IconWorkspaceLayout, IconPanelLeft, IconGithub,
	IconDevices, IconAgent, IconRefresh, IconQuota, IconStats, IconDoctor
} from '#lib/icons.ts';
import type { SettingsGroupId, SettingsSection } from '#lib/settings/navigation.ts';

export interface SectionMeta {
	icon: Component;
	label: () => string;
	intro: () => string;
	/** Parole con cui si cerca la voce, oltre al nome. */
	keywords: () => string;
}

export const GROUP_LABELS: Record<SettingsGroupId, () => string> = {
	models: m.stg_group_models,
	interface: m.stg_group_interface,
	work: m.stg_group_work,
	projects: m.stg_group_projects,
	connections: m.stg_group_connections,
	activity: m.stg_group_activity
};

export const SECTION_META: Record<SettingsSection, SectionMeta> = {
	roles: { icon: IconRoles, label: m.stg_roles_label, intro: m.stg_roles_intro, keywords: m.stg_roles_keywords },
	providers: { icon: IconPlug, label: m.stg_providers_label, intro: m.stg_providers_intro, keywords: m.stg_providers_keywords },
	free: { icon: IconGift, label: m.stg_free_label, intro: m.stg_free_intro, keywords: m.stg_free_keywords },
	general: { icon: IconSampling, label: m.stg_general_label, intro: m.stg_general_intro, keywords: m.stg_general_keywords },
	appearance: { icon: IconPalette, label: m.stg_appearance_label, intro: m.stg_appearance_intro, keywords: m.stg_appearance_keywords },
	notifications: { icon: IconBell, label: m.stg_notifications_label, intro: m.stg_notifications_intro, keywords: m.stg_notifications_keywords },
	capture: { icon: IconCaptureArea, label: m.stg_capture_label, intro: m.stg_capture_intro, keywords: m.stg_capture_keywords },
	chat: { icon: IconComment, label: m.stg_chat_label, intro: m.stg_chat_intro, keywords: m.stg_chat_keywords },
	assistant: { icon: IconSparkles, label: m.stg_assistant_label, intro: m.stg_assistant_intro, keywords: m.stg_assistant_keywords },
	commands: { icon: IconCommand, label: m.stg_commands_label, intro: m.stg_commands_intro, keywords: m.stg_commands_keywords },
	suggestions: { icon: IconLightbulb, label: m.stg_suggestions_label, intro: m.stg_suggestions_intro, keywords: m.stg_suggestions_keywords },
	tasks: { icon: IconTasks, label: m.stg_tasks_label, intro: m.stg_tasks_intro, keywords: m.stg_tasks_keywords },
	workspace: { icon: IconWorkspaceLayout, label: m.stg_workspace_label, intro: m.stg_workspace_intro, keywords: m.stg_workspace_keywords },
	projectBar: { icon: IconPanelLeft, label: m.stg_projectbar_label, intro: m.stg_projectbar_intro, keywords: m.stg_projectbar_keywords },
	github: { icon: IconGithub, label: m.stg_github_label, intro: m.stg_github_intro, keywords: m.stg_github_keywords },
	devices: { icon: IconDevices, label: m.stg_devices_label, intro: m.stg_devices_intro, keywords: m.stg_devices_keywords },
	agentAccess: { icon: IconAgent, label: m.stg_agentaccess_label, intro: m.stg_agentaccess_intro, keywords: m.stg_agentaccess_keywords },
	updates: { icon: IconRefresh, label: m.stg_updates_label, intro: m.stg_updates_intro, keywords: m.stg_updates_keywords },
	backgroundJobs: { icon: IconQuota, label: m.stg_performance_label, intro: m.stg_performance_intro, keywords: m.stg_performance_keywords },
	stats: { icon: IconStats, label: m.stg_stats_label, intro: m.stg_stats_intro, keywords: m.stg_stats_keywords },
	doctor: { icon: IconDoctor, label: m.stg_doctor_label, intro: m.stg_doctor_intro, keywords: m.stg_doctor_keywords }
};
