/**
 * Registro delle icone di Studio.
 *
 * Regola: nessun componente importa direttamente da `@lucide/svelte`. Le icone
 * entrano da qui con un nome che dice a cosa servono, non come sono disegnate:
 * cambiare il glifo di un'azione e' una riga in questo file, non una caccia in
 * trentasette componenti.
 *
 * La dimensione arriva dalla regola globale `svg.lucide` in `app.css`, che legge
 * `--icon-size` (14px per default): chi ha bisogno di un'altra misura la imposta
 * sul contenitore, e tutte le icone dentro la seguono. La prop `size` non si usa.
 *
 * Vietato: emoji come icona. Il font emoji del sistema porta il suo colore e
 * cambia forma tra Windows e macOS, quindi rompe sia la palette (DESIGN.md §2)
 * sia la coerenza del disegno.
 */

// Ruolo attivo del composer quando lo spazio non basta per il nome.
export { default as IconRole } from '@lucide/svelte/icons/user-round';

// Affordance: apertura, chiusura, direzione, conferma.
export { default as IconClose } from '@lucide/svelte/icons/x';
export { default as IconCheck } from '@lucide/svelte/icons/check';
export { default as IconPlus } from '@lucide/svelte/icons/plus';
export { default as IconChevronRight } from '@lucide/svelte/icons/chevron-right';
export { default as IconChevronLeft } from '@lucide/svelte/icons/chevron-left';
export { default as IconChevronDown } from '@lucide/svelte/icons/chevron-down';
export { default as IconChevronUp } from '@lucide/svelte/icons/chevron-up';
export { default as IconArrowRight } from '@lucide/svelte/icons/arrow-right';
export { default as IconArrowLeft } from '@lucide/svelte/icons/arrow-left';
export { default as IconArrowDown } from '@lucide/svelte/icons/arrow-down';
export { default as IconArrowUp } from '@lucide/svelte/icons/arrow-up';
export { default as IconExternalLink } from '@lucide/svelte/icons/external-link';
export { default as IconRefresh } from '@lucide/svelte/icons/refresh-cw';
export { default as IconLoop } from '@lucide/svelte/icons/rotate-ccw';
export { default as IconZoomIn } from '@lucide/svelte/icons/zoom-in';
export { default as IconZoomOut } from '@lucide/svelte/icons/zoom-out';
export { default as IconSearch } from '@lucide/svelte/icons/search';
export { default as IconBell } from '@lucide/svelte/icons/bell';
export { default as IconBellOff } from '@lucide/svelte/icons/bell-off';
export { default as IconGlobe } from '@lucide/svelte/icons/globe';
export { default as IconLock } from '@lucide/svelte/icons/lock';
export { default as IconCamera } from '@lucide/svelte/icons/camera';
export { default as IconCalendar } from '@lucide/svelte/icons/calendar';
export { default as IconAttach } from '@lucide/svelte/icons/paperclip';
export { default as IconPin } from '@lucide/svelte/icons/pin';
export { default as IconPinned } from '@lucide/svelte/icons/pin-off';
export { default as IconSparkles } from '@lucide/svelte/icons/sparkles';
export { default as IconMaximize } from '@lucide/svelte/icons/maximize-2';

// Barra dei progetti e guscio.
export { default as IconGhost } from '@lucide/svelte/icons/ghost';
export { default as IconNewChat } from '@lucide/svelte/icons/message-square-plus';
export { default as IconSettings } from '@lucide/svelte/icons/settings';
export { default as IconWarning } from '@lucide/svelte/icons/triangle-alert';
export { default as IconInfo } from '@lucide/svelte/icons/info';
export { default as IconQuota } from '@lucide/svelte/icons/gauge';
export { default as IconSampling } from '@lucide/svelte/icons/sliders-horizontal';
export { default as IconKeyboard } from '@lucide/svelte/icons/keyboard';
export { default as IconRemote } from '@lucide/svelte/icons/cast';
export { default as IconPhone } from '@lucide/svelte/icons/smartphone';
export { default as IconMonitor } from '@lucide/svelte/icons/monitor';
export { default as IconJobs } from '@lucide/svelte/icons/layers-2';

// Azioni su un progetto.
export { default as IconFolderOpen } from '@lucide/svelte/icons/folder-open';
export { default as IconFile } from '@lucide/svelte/icons/file';
// Albero dei file: una forma per famiglia, mai una tinta per estensione.
export { default as IconFolder } from '@lucide/svelte/icons/folder';
// Stati vuoti: una forma per variante, neutra (l'accento resta all'azione).
export { default as IconFolderPlus } from '@lucide/svelte/icons/folder-plus';
export { default as IconListTodo } from '@lucide/svelte/icons/list-todo';
export { default as IconCircleAlert } from '@lucide/svelte/icons/circle-alert';
export { default as IconCircleCheck } from '@lucide/svelte/icons/circle-check';
export { default as IconFileCode } from '@lucide/svelte/icons/file-code';
export { default as IconFileBraces } from '@lucide/svelte/icons/file-braces';
export { default as IconFileText } from '@lucide/svelte/icons/file-text';
export { default as IconFileImage } from '@lucide/svelte/icons/file-image';
export { default as IconFileArchive } from '@lucide/svelte/icons/file-archive';
export { default as IconFileCog } from '@lucide/svelte/icons/file-cog';
export { default as IconFileLock } from '@lucide/svelte/icons/file-lock';
export { default as IconFileTerminal } from '@lucide/svelte/icons/file-terminal';
export { default as IconFileMusic } from '@lucide/svelte/icons/file-music';
export { default as IconFileVideo } from '@lucide/svelte/icons/file-video-camera';
export { default as IconFileModel } from '@lucide/svelte/icons/box';
export { default as IconFileSpreadsheet } from '@lucide/svelte/icons/file-spreadsheet';
export { default as IconDatabase } from '@lucide/svelte/icons/database';
export { default as IconCopy } from '@lucide/svelte/icons/copy';
export { default as IconTerminal } from '@lucide/svelte/icons/square-terminal';
export { default as IconEditor } from '@lucide/svelte/icons/code';
export { default as IconRename } from '@lucide/svelte/icons/square-pen';
export { default as IconPlay } from '@lucide/svelte/icons/play';
export { default as IconQueue } from '@lucide/svelte/icons/list';
export { default as IconAuto } from '@lucide/svelte/icons/zap';
export { default as IconCloseOthers } from '@lucide/svelte/icons/square-x';
export { default as IconGitBranch } from '@lucide/svelte/icons/git-branch';
export { default as IconCommit } from '@lucide/svelte/icons/git-commit-horizontal';
export { default as IconRule } from '@lucide/svelte/icons/scroll-text';
export { default as IconSkill } from '@lucide/svelte/icons/wand-sparkles';
export { default as IconDownload } from '@lucide/svelte/icons/download';
export { default as IconCloud } from '@lucide/svelte/icons/cloud';
export { default as IconGithub } from './icons/IconGithub.svelte';

// Editor: viste del file e barra delle schede.
export { default as IconViewCode } from '@lucide/svelte/icons/code';
export { default as IconViewSplit } from '@lucide/svelte/icons/columns-2';
export { default as IconViewPreview } from '@lucide/svelte/icons/eye';
export { default as IconEyeOff } from '@lucide/svelte/icons/eye-off';
export { default as IconDiff } from '@lucide/svelte/icons/file-diff';

// Menu contestuali e modifica testo.
export { default as IconUndo } from '@lucide/svelte/icons/undo';
export { default as IconRoute } from '@lucide/svelte/icons/route';
export { default as IconRedo } from '@lucide/svelte/icons/redo';
export { default as IconCut } from '@lucide/svelte/icons/scissors';
export { default as IconPaste } from '@lucide/svelte/icons/clipboard-paste';
export { default as IconSelectAll } from '@lucide/svelte/icons/text-select';
export { default as IconTrash } from '@lucide/svelte/icons/trash-2';
export { default as IconNewFile } from '@lucide/svelte/icons/file-plus';
export { default as IconNewFolder } from '@lucide/svelte/icons/folder-plus';
export { default as IconSave } from '@lucide/svelte/icons/save';
export { default as IconClear } from '@lucide/svelte/icons/eraser';
// Stato: le stesse quattro forme per task, job, subagent e todo.
export { default as IconStatusPending } from '@lucide/svelte/icons/circle';
export { default as IconStatusRunning } from '@lucide/svelte/icons/circle-dot';
export { default as IconStatusDone } from '@lucide/svelte/icons/check';
export { default as IconStatusFailed } from '@lucide/svelte/icons/circle-x';

// Controlli di scelta dentro le card degli strumenti.
export { default as IconCheckbox } from '@lucide/svelte/icons/square';
export { default as IconCheckboxChecked } from '@lucide/svelte/icons/square-check';
export { default as IconRadio } from '@lucide/svelte/icons/circle';
export { default as IconRadioChecked } from '@lucide/svelte/icons/circle-dot';
export { default as IconNote } from '@lucide/svelte/icons/notebook-pen';
export { default as IconAsk } from '@lucide/svelte/icons/message-circle-question-mark';

// Ruoli dei modelli: un segno per ruolo, usato da badge e selettori.
export { default as IconRoleDefault } from '@lucide/svelte/icons/message-circle';
export { default as IconRolePlan } from '@lucide/svelte/icons/diamond';
export { default as IconRoleSmol } from '@lucide/svelte/icons/zap';
export { default as IconRoleSlow } from '@lucide/svelte/icons/infinity';
export { default as IconRoleVision } from '@lucide/svelte/icons/eye';
export { default as IconContextWindow } from '@lucide/svelte/icons/scan-text';
export { default as IconRoleTask } from '@lucide/svelte/icons/split';
export { default as IconRoleCommit } from '@lucide/svelte/icons/git-commit-horizontal';
export { default as IconRoleAdvisor } from '@lucide/svelte/icons/shield-check';

// Ruolo `free`: un regalo per il pool di modelli gratuiti gestito da Studio.
export { default as IconGift } from '@lucide/svelte/icons/gift';

// Gestione modelli: ciclo Ctrl+P, account, provider e plugin.
export { default as IconCycle } from '@lucide/svelte/icons/repeat-2';
export { default as IconAccount } from '@lucide/svelte/icons/circle-user-round';
export { default as IconKey } from '@lucide/svelte/icons/key-round';
export { default as IconModels } from '@lucide/svelte/icons/boxes';
export { default as IconPlug } from '@lucide/svelte/icons/plug';

// Intelligenza e ragionamento (Thinking effort)
export { default as IconBrain } from '@lucide/svelte/icons/brain';
export { default as IconPrewalk } from '@lucide/svelte/icons/footprints';

// Manipolazione e trascinamento
export { default as IconGrip } from '@lucide/svelte/icons/grip-vertical';
export { default as IconPencil } from '@lucide/svelte/icons/pencil';

// Diramazioni della sessione (menu dei messaggi, pannello Rami).
export { default as IconMore } from '@lucide/svelte/icons/ellipsis';
export { default as IconFork } from '@lucide/svelte/icons/git-fork';
export { default as IconEditRetry } from '@lucide/svelte/icons/pencil-line';

// Varie.
export { default as IconDiamond } from '@lucide/svelte/icons/diamond';
export { default as IconSubagents } from '@lucide/svelte/icons/split';

// Modalita, limiti, riscaldamento cache e obiettivi.
export { default as IconTarget } from '@lucide/svelte/icons/target';
export { default as IconFlame } from '@lucide/svelte/icons/flame';
export { default as IconFastMode } from '@lucide/svelte/icons/zap';
export { default as IconSlowMode } from '@lucide/svelte/icons/turtle';
export { default as IconPause } from '@lucide/svelte/icons/pause';
// Task programmati: al reset della quota o non prima di un orario.
export { default as IconSchedule } from '@lucide/svelte/icons/clock';
// Ripetizione (/loop): pillola «Ripeti» e pannello del composer.
export { default as IconRepeat } from '@lucide/svelte/icons/repeat';
// Inspector e Browser Live.
export { default as IconInspect } from '@lucide/svelte/icons/mouse-pointer-click';
// Laboratorio «Indica e disegna»: riquadro che raccoglie gli elementi di un'area.
export { default as IconAreaSelect } from '@lucide/svelte/icons/square-dashed-mouse-pointer';
export { default as IconNetwork } from '@lucide/svelte/icons/activity';
export { default as IconHistory } from '@lucide/svelte/icons/history';
// Domande a margine (/btw): riquadro, approfondimento, citazione nel composer.
export { default as IconAside } from '@lucide/svelte/icons/message-square-quote';
export { default as IconFollowUp } from '@lucide/svelte/icons/corner-down-right';
export { default as IconQuote } from '@lucide/svelte/icons/quote';
export { default as IconSend } from '@lucide/svelte/icons/send';
export { default as IconStop } from '@lucide/svelte/icons/square';
export { default as IconAt } from '@lucide/svelte/icons/at-sign';
export { default as IconMic } from '@lucide/svelte/icons/mic';

// Layout e pannelli.
export { default as IconColumns3 } from '@lucide/svelte/icons/columns-3';
export { default as IconRows2 } from '@lucide/svelte/icons/rows-2';
export { default as IconPanelLeft } from '@lucide/svelte/icons/panel-left';
export { default as IconPanelLeftClose } from '@lucide/svelte/icons/panel-left-close';
export { default as IconPanelLeftOpen } from '@lucide/svelte/icons/panel-left-open';
export { default as IconPanelRightClose } from '@lucide/svelte/icons/panel-right-close';
export { default as IconPanelRightOpen } from '@lucide/svelte/icons/panel-right-open';

// Laboratorio prototipi e Studio Design.
export { default as IconLab } from '@lucide/svelte/icons/flask-conical';
export { default as IconLayoutGrid } from '@lucide/svelte/icons/layout-grid';
export { default as IconDesign } from '@lucide/svelte/icons/pen-tool';

// Modalita' Piano della chat GUI: pillola, card del piano, strade di esecuzione.
export { default as IconPlan } from '@lucide/svelte/icons/clipboard-list';
export { default as IconComment } from '@lucide/svelte/icons/message-square';
export { default as IconCompact } from '@lucide/svelte/icons/fold-vertical';
export { default as IconKeepHistory } from '@lucide/svelte/icons/list';

// Loghi provider di inferenza
export { default as ProviderLogo } from './components/models/ProviderLogo.svelte';
