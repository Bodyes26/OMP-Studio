# Changelog

*English: this file · Italiano: [CHANGELOG.md](CHANGELOG.md)*

All notable changes to omp-studio-app.
Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versioning adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The `[Unreleased]` section is the staging area for completed work not yet
released: items are closed into a version via `npm run release -- <version>`.

## [Unreleased]

## [2.1.0] - 2027-01-02

### Added

- **Design: Browser path** — In Settings → General, you can also follow new screenshots in Studio Design and view them alongside the prototype. The card stays in chat (BRW-013, SD-052). <!-- mostra: settings/general -->

- **Performance: Multi-agent diagnostics** — The local report shows response times for keystrokes and clicks, frame delays and session load without recording what you type (PERF-021).

- **Design: Real components on boards** — Try Svelte 5 and React components with data, styles and variants without changing the project. Each version keeps its compiled page (SD-049…SD-051).

- **Queue: Read tasks without opening the editor** — In the list below the composer and on the board, “Read” expands the full text. Copy it, compare several open tasks or use the pencil to edit. Model and directive names wrap on the board instead of getting cut off (CMP-093).
- **Agents: Parallel work** — While the agent is working, “Run in parallel” in the send menu hands the message to a copy that already knows the chat and can edit files. From an aside, “Have it done” does the same, or type `/tan`. A row in the chat shows its progress, with its own “Stop”: the chat's Stop leaves it running. It does not start in Plan mode. Requires omp 19.9.2 (VSUB-025…VSUB-030, CMP-094, CMP-095).
- **Composer: Pause** — Next to Stop, suspend the agent, subagents and parallel work, then resume where they left off. A command already running still finishes; messages written meanwhile are sent when you resume. Requires omp 19.9.2 (CMP-096).
- **Agents: Provider logo** — Each subagent's model now shows its provider logo, as in the model picker (VSUB-023).
- **Settings: A new window, twenty-one pages** — Settings are grouped in six groups: Models and accounts, Interface, Chat and tasks, Projects, Connections, Activity and diagnosis. Search with ⌘/Ctrl+K, go back with the arrow and see «See also» at the bottom of every page. Roles, Providers and Free models sit at the top; the old Companion, Accessibility and Studio usage sections live inside General, Appearance and Statistics (IMP-001, IMP-012, IMP-013). <!-- mostra: settings/general -->
- **Settings: Roles and providers save at once** — Every model, fallback or provider choice applies immediately, with «Undo» and the old value back if saving fails. «Save changes» is gone (IMP-014). <!-- mostra: settings/roles -->
- **Settings: Connect a provider without the terminal** — Sign-in and the API key now happen in a Studio field, with the terminal only as a fallback. The key stays out of logs and process arguments (IMP-015, SAL-003, SAL-004, SET-040). <!-- mostra: settings/providers -->
- **Settings: Hide a model from the pickers** — In Providers you take a model out of Studio's lists without touching omp's configuration: it stays assigned where it was in use and still works from the terminal (IMP-016). <!-- mostra: settings/providers -->
- **Settings: Free models in your own order** — Drag pool and fallback models into the order you want; manual order replaces «Pin», with «Back to Studio's order». You can also leave a whole provider out of free models (IMP-017, FREE-031, FREE-032). <!-- mostra: settings/models/free -->
- **Settings: Pick the chat model without opening Settings** — `/model`, an exhausted quota and Ctrl+Alt+M open the picker on its own: one model is one entry even across accounts, filterable by cost, vision and reasoning (IMP-018). <!-- mostra: settings/roles -->
- **Settings: Devices as a map, with a server guide** — Computers, phones and server in one map, guided pairing with codes, QR and ready-made server files. Agent access and Updates live in the same window (IMP-003, IMP-004, IMP-009).
- **Settings: Guided server update** — In Devices, Studio tells you when the connection server is still on an earlier version, even if it keeps working. Copy the command to run on the server, or the instructions for an agent (R-MI-104). <!-- mostra: settings/devices -->
- **Settings: Editor and terminal with your system fonts** — Choose among the installed fixed-width fonts and watch the preview while you change size, tab or minimap (IMP-013).
- **Settings: Studio Doctor shows permissions** — On macOS it says what to allow and opens the System pane; the report can be copied or handed to an agent with one click (IMP-013).

### Changed

- **Queue: Sharper built-in directives** — Plan Mode, Discussion & Requirements, Minimal Solution and Online Web Research follow the providers' latest guidance: they say what waits for your approval, ask only what the code can't answer and cite dated sources. Texts you edited stay yours; tasks already queued offer “Update”.
- **Performance: Heavy commands take turns** — Builds, type checks and tests started by agents no longer overlap: the others wait their turn and still start after a maximum time. Choose how many run together in Settings → Performance (PERF-023). <!-- mostra: settings/backgroundJobs -->
- **Performance: Queued builds and tests** — See why a command is waiting in chat, start it now or cancel it. Open the affected chats from the status bar. Settings → Performance shows current activity and lets you change the limit for open sessions. Automatic mode accounts for available RAM. Commands still start when their wait expires (PERF-023, PERF-031…034). <!-- mostra: settings/backgroundJobs -->
- **Performance: Idle chats** — A hidden chat with no work for 30 minutes closes its process and frees memory. It reopens on its own when you return or write to it. Change the time, or turn this off, in Settings → Performance (PERF-026). <!-- mostra: settings/backgroundJobs -->
- **Performance: Git inside Studio** — Status, diffs and ignored files are read without starting the `git` program each time. Commits, pushes and merges still use Git (PERF-028).
- **Performance: Projects on another machine** — The Git panel opens with a single request, and only changed parts travel between computers (PERF-029).
- **Performance: Designs and prototypes apart from chat** — On macOS, boards and Lab prototypes run in a separate view and no longer slow down typing in chat (PERF-030).
- **Agents: Grouped reads** — After three single reads in a row, the agent gets a reminder to group the next ones (PERF-025).
- **Performance: Concurrent chats** — Studio batches subagent updates and defers syntax highlighting and diagram rendering outside the visible area (PERF-022).
- **Performance: Background work** — Git, the editor, history and linked copies avoid repeated reads. Visible Lab previews and composer requests take priority (PERF-022).
- **Performance: Linked windows and machines** — Ask drafts reuse images already sent, and Remote rebuilds only the parts of projects that changed (PERF-022).
- **Chat: Queued messages** — Above the composer, see when each message will be sent. Edit, remove or move it to the current turn directly from its bubble (CMP-092).
- **Design: Approve in chat** — When you approve a design or ask to implement it, the agent marks the chosen version and its spec as approved without asking for another click (SD-048).
- **Composer: Images work the same everywhere** — Companion, tasks and Remote handle images like the chat: a badge in the text, no thumbnails above. With several attachments you get the collection (CMP-091).
- **Machines: Move a chat even while the agent works** — Choose “Stop and move”: agent and subagents stop, the chat and its changes move to the other computer and the work resumes there by itself. Or wait for it to finish, as before (R-MI-101).
- **Machines: Moves visible on both computers** — Confirmation, progress and errors share a single panel, the same on both. Answer, retry or cancel from the one in front of you (R-MI-102).
- **Machines: Keep driving a chat after moving it** — The computer it left stays on the chat with full control while it works on the other one. If it doesn't open, you can bring it back with its files (R-MI-102).

### Fixed

- **Queue: Directives in your language** — The built-in directive texts, names and descriptions follow the interface language. Those you edited stay as you wrote them.
- **Queue: Your directives in tasks created by agents too** — When an agent adds a task with Plan, Discussion, Minimal or Research, the text you customized applies.
- **Design: Readable history with several directives** — The version list shows your request without the built-in directive texts, even when there are several.
- **Chat: Cleaner tables on hover** — In tables shown as text, the row under the pointer is no longer highlighted. Highlighting stays in the grid view (GRA-026).
- **Remote: Chat cursor** — When the keyboard opens, the field scrolls to keep the line you're typing visible, even in long drafts (R-REM-04, R-REM-29).
- **Git: New branch while main is working** — The “New branch” tab opens even while the agent on main is working. Before, you were sent straight back to main (RAM-029).
- **Git: Delete a branch whose folder is gone** — The branch is deleted even if its folder was already removed by hand. If Git refuses, you see why and the branch doesn't show up among closed ones (RAM-043).
- **Agents: Agent requests always visible** — The proposal to open an isolated branch and the brief review appear above the conversation even when the chat has no card to show them in. Before, the agent waited without you seeing the question. You really have 30 minutes to answer, not 5; if the agent is stopped, the request closes and a notice tells you (RAM-044, R-LAB-09).
- **Agents: Stop also stops subagents** — They used to look stopped but kept working and changing files (VSUB-024).
- **Updates: No computer goes back** — When you open updates, Studio first checks the computer you are using. Another computer on a newer version is no longer taken back to the old one (AGG-015).
- **Updates: No more 403 error** — Studio checks for and downloads updates with your GitHub account when connected. Without it, when GitHub limits requests from your network, you see what time to try again (AGG-016).
- **Machines: Chats move again** — Moving a chat no longer stops with “Invalid session transcript”, even after its title changes. If a chat cannot be moved, Studio says so before stopping the agent (R-MI-14, R-MI-101).
- **Machines: Reopening after a move** — Studio waits until the chat has really opened on the other computer, even a slow one, then resumes the work. If it doesn't open, “Reopen” tries again without moving it twice (R-MI-101).
- **Machines: The window follows the running chat** — When another computer opens a chat on this one, a window sitting on an empty chat shows it by itself. If you were using another chat, a notice offers to open it (R-MI-103).
- **Chat: Readable shortcuts** — The key shown inside coloured buttons is now legible.
- **Chat: Name of the applied rule** — When an automatic rule sends the agent a reminder, the chat shows its name instead of “Context rules: none” (OMP-11).

### Removed

- **Composer: Dictation** — The microphone button is gone and Studio no longer asks for microphone access (OMP-06).
## [2.0.2] - 2026-12-30

### Added

- **Chat: Tables adapt to their content** — Read explanations, results, shares and comparisons even in a narrow chat. Use the three-dot menu to switch to the grid, search, copy or download. When unsure, Studio sends a sample to `@smol` unless Local only is selected (GRA-026, GRA-027).

- **Agents: Subagents and exhausted quota** — If a subagent's model is out of quota, Studio switches to the fallback right away and tells you when it resets. If you asked for that model yourself, the agent asks you first (SUB-010…012).
- **Chat: Generated audio, video and 3D** — Listen to, watch or rotate what the agent generates right in the chat, below its work. Requires omp 19.9 (OMP-10).
- **Remote: Design and history** — On your phone you can try boards, comment on a specific point, approve a version and resume a chat from history (R-REM-45, R-REM-47).

- **Git: A new branch is an empty chat** — The + opens the normal chat right away: write and go. Branch and folder are created with your first message and Studio picks the name. From “Starts from main” you can change the base, open an existing branch or make it a prototype (RAM-029, RAM-030).
- **Git: Merge into main in one click** — When the work is done the chat asks whether to merge. If main is working or waiting for your answer, Studio merges as soon as it can, before the next queued task and even with the window hidden (RAM-033, RAM-034).
- **Git: Undo and restore branches** — “Undo” brings main, branch and folder back as they were. “All branches” keeps the recently closed ones for 30 days, merged or deleted, with their local files (RAM-036, RAM-037, RAM-038).
- **Git: Conflicts resolved in the branch** — If main changed the same lines, the branch agent combines both versions and runs the tests again without touching main. Then you choose whether to discuss it with main or merge as is (RAM-035).
- **Settings: Local intelligence on Mac** — On compatible Macs, use Apple Intelligence for lane and prototype names, task and session titles, and chat classification and rewriting. Choose Automatic, omp only or Local only under Background jobs (LOC-001…003). <!-- mostra: settings/backgroundJobs -->

- **Questions: Answer later** — If you close Studio while a question is waiting, the form reopens by itself when you resume the session. The last unanswered question also has an “Answer now” button (ASK-033, ASK-034).
- **Design: Watch a board take shape** — While the agent works, the parts still to be written are stone made of characters, in their real position, and are uncovered when they actually arrive. You see which part is being written and when the version is finished, even if the agent stops to ask you a question; until then it can't be approved (SD-031).
- **Design: Several agents on one board** — The agent can hand different boards, or different parts of the same board, to several subagents at once: everything lands in the same version. An agent about to overwrite another's work is stopped (SD-035).
- **Design: The agent tries boards in Studio** — The agent clicks, types, drags and measures inside the board and captures images of it, even halfway through an animation, without opening its own browser and without taking your keyboard while you type (SD-039, SD-041).
- **Design: Start over and shortcuts** — “Start over” returns a prototype to its initial state. Ctrl+PageUp and Ctrl+PageDown move between boards even while you type; double-clicking outside the board goes back to all boards (SD-026, SD-034).

### Changed

- **Agents: Readable subagents** — Above the composer you see what each subagent is doing, what it was asked, what it answered and who it talks to. Finishes and errors in chat take one line: a click, also on the creation line, opens the details there, even in reopened chats (VSUB-013…022).
- **Composer: More precise context** — The context panel separates messages, replies, thinking and tools, and the sum matches the total. It also shows when the chat compacts by itself and the active model preset. Requires omp 19.9 (OMP-08, OMP-09).
- **Queue: Run in the open branch** — When you press “Run” in a new or idle branch, the task starts there, even if it was saved for main. If that branch is working, Studio creates a new one. With two computers, update both (RAM-040).
- **Git: Cleaner branch bar** — Each branch shows its name and at most one sign: working, waiting, needs you, ready. Hover it to read the status and find the buttons (RAM-031).
- **Git: Branches close on their own after merging** — Studio removes folder and branch without asking anything else, also on the other computer and on GitHub if there is no extra work there. If the computer is off, it happens when it is back online (RAM-036, RAM-039).
- **Chat: Images in the sentence** — After you send a message, the thumbnail stays next to its name as in the composer, without changing line spacing. Open it with a click or the keyboard. Unreferenced photos stay inside the bubble (CMP-089).
- **Design: Easier zoom and scrolling** — Zoom is gradual and stays put under the pointer, even over a prototype. Clicking the percentage switches between 100% and fit, like Ctrl+0; Space or the middle button drags the view, which no longer loses the boards. Two versions side by side scroll together (SD-043…SD-047).
- **Design: Return to recent canvases** — When you switch projects, the last three canvases keep the open board, zoom and prototype state. On return, Studio checks for updates without reloading unchanged boards (SD-042).
- **Queue: Cleaner task merging** — When you merge several tasks, the new one holds the numbered texts and the photos, with no codes. Saving removes the originals from the queue, on Remote and your other computers too, and “Undo” puts them back. If preparation is set to run on save, the rewrite starts by itself, takes the merge into account and also suggests the title. “Merge with…” and the switch for deleting the originals are gone (CMP-088).
- **Design: Matching switches everywhere** — All switches now have the same pill shape as the project’s Assistant menu (GRA-021).
- **Models: New picker** — Providers sit in a column of logos and open with a click or with ← and →, so you no longer scroll the whole list. The model in use has a tinted row, the legend at the bottom is gone, and results move in and out smoothly as you type. It applies wherever you choose a model, Remote included (GRA-023).
- **Projects: Highlighted search text** — In every search, matching letters get a theme-coloured background that covers them as you type and retracts as you delete (GRA-024).
- **Projects: No more coloured outlines** — Search boxes, fields, buttons and rows no longer show a coloured frame when focused, on desktop and Remote. When you use the keyboard, a neutral tint marks the active control (GRA-022).
- **Design: Drafts first, then code** — When you ask for variants, the agent is told to show you simple drafts at once, then stop and wait for your choice before refining them or touching the code. The tab opens as soon as it starts writing, even for a new design (SD-037, SD-038, SD-040).
- **Design: One tab per design** — Each design has its own tab next to your files, with its name. Open the others from the “…” menu or with `/design` (SD-033).
- **Design: Tidier toolbar** — Version on the left, board in the centre, actions on the right, with Compare and Approve always visible. Zoom now sits on the canvas (SD-032).
- **Design: Instant version switching** — Going back to a version you have already seen reloads nothing, and the prototype is as you left it. Only changed boards move, and a board opens by growing from its place (SD-025, SD-026, SD-027, SD-029).
- **Design: Feedback on every action** — Approve, rename, specification, archive and Add to chat show progress and result where you clicked. If something fails you can retry without typing it again (SD-030).
- **Design: Faster prototypes** — The agent writes shared styles once per design and fixes a single part without resending the whole board (SD-036).
- **Composer: Consistent line spacing** — Adding a `/` command, a file or an attachment no longer increases the space between lines, in chat and in the companion (CMP-087).
- **Chat: Warnings only when needed** — The warning at the end of a reply appears for a failed check left unresolved, a question that timed out, or something the agent flags. A check merely mentioned in a script or a search no longer triggers it (Gate R40).
- **Notifications: New toasts** — Toasts and notices above the composer share one style and stack up: you see the latest, the others peek out behind it, and pointing at them opens them all. The dotted background shrinks with the time left, from 3 to 5 seconds. They also show above open windows (GRA-025).
- **Notifications: Fewer toasts from the other computer** — “Saved the session” no longer appears: Studio alerts you only if saving fails or takes over 10 seconds. Other confirmations show only once, even when you switch branches, and an error you close with the X doesn't come back (IMP-006).
- **Notifications: A single toast when you save a task** — On another computer's project you only see “Task saved”, for 3 seconds instead of 5. The queue alerts you only on an error or if the other computer doesn't confirm within 10 seconds (IMP-006).
- **Remote: Only open branches** — On your phone, a project lists only the branches open in Studio, no longer the archived or closed ones (R-REM-40).
- **Remote: Projects and new chat** — See active branches and questions at a glance, answer one question at a time above the composer and manage the project queue on its own screen (R-REM-41, R-REM-42, R-REM-43, R-REM-46).
- **Machines: Fewer connection notices** — When your other computer drops or comes back while you aren't working on it, nothing appears. If it drops during work, only its chat says so after 30 seconds, and the notice goes away when it returns (R-MI-51, IMP-008).
- **Machines: Incoming commits only in their project** — The notice about commits arriving from the other computer appears only while you are looking at that project. The same goes for merged copies and blocked updates (R-MI-51).
- **Composer: Commands sorted by use** — When you type `/`, the commands and skills you use most come first, counting your other connected computers too. On a tie, names starting with what you typed win. It works in chat, tasks, the Companion and Remote (CMP-090).
- **Remote: System theme** — On your phone the appearance follows the system's light and dark mode and switches by itself. In Settings › Appearance you can keep it light or dark, or follow Studio's theme (R-REM-48).
 - **Companion: The outcome in one line** — Next to projects to read you see the beginning of the agent's reply instead of the end-of-turn warning. The summary on your phone does the same (CPN-008).
- **Machines: Switching computers stays inside the GUI** — When you switch to another computer, the stone π and route appear only in the chat column, as a light glass that lets you glimpse the blurred conversation underneath. Files and editor stay visible (R-MI-81).

### Fixed

- **Git: Merge status in branch chat** — After you click Merge, the button is disabled and the chat shows progress in Studio’s language, even when another computer handles the merge (RAM-042).
- **Companion: Branch names match the branch bar** — In the questions list the lane shows its branch-bar name (`main`, the current work title) instead of “Principale” or “wt-23” (RAM-003, CPN-011).
- **Chat: Images in tasks** — When you start a task, previews stay where you inserted the images in the composer, without repeating the filename in the text (CMP-089).
- **Questions: Always visible** — If you open a chat already stopped on a question, even from another computer, the question shows up right away with the latest messages. It used to stay on “thinking” until you stopped the agent. The branch also shows it is waiting for you instead of looking busy (ASK-035).
- **Chat: No messages between agents** — Messages subagents exchange, such as “Irc Relay”, no longer show up in the chat: you read them in the subagent (VSUB-014).
- **Chat: Subagent count** — The subagents row uses the singular when there is only one and no longer counts failed or stopped ones as completed: they are shown separately (VSUB-020).
- **Git: Context menu in All branches** — Right-click a branch to use the same commands as on its badge, even when it’s hidden from the bar, without opening it first (RAM-029).
- **Queue: Starting tasks shared between computers** — Starting, editing, moving or deleting a task that exists on several computers from another computer or your phone always acts on the right copy. It could previously fail with “does not belong to project” (R-REM-19).
- **Queue: Tasks always belong to the project** — A task saved by the agent while working on a branch goes to the project queue. Before, it stayed in the branch folder and could no longer be found (RAM-040).
- **Git: Deleting a branch with local files** — After a merge, if the branch folder contains ignored files, the question lists them and lets you confirm. Before, every attempt failed with an error (RAM-015).
- **Git: End-of-turn commit with ignored files** — A folder that Git starts ignoring during the work no longer blocks or slows down the automatic commit (R-MI-73).
- **Remote: Live steps** — While the agent works, you see the last five steps as in Studio, without the last line of the reply appearing twice (R-REM-44).
- **Design: New version after an answer** — When you answer the agent’s question, even after reopening Studio, the first change to the boards creates a new version instead of updating the previous one (SD-017).
- **Agents: Plan and /loop after /reload** — With omp 19.8.15 and later, `/reload` no longer takes away the agent's tool for submitting the plan, and a `/loop` run stays paused without sending another round (OMP-03).
- **Models: Images in custom models** — Models you add to a provider and free models found by Studio are no longer marked “text only”: omp decides, or you choose next to each model. Switch the ones you had added by hand to “Images: auto”.
- **Models: StepFun logo** — StepFun and Step Plan providers have their logo.
- **Machines: Fewer requests while idle** — When project copies and open tabs stay the same, Studio avoids repeating Git checks in chat and sending the same file list to the other computer (PERF-003, PERF-004).
- **Machines: Closed branches staying in the bar** — A branch closed on one computer no longer shows up in the other computer's branch bar (RAM-005, RAM-017).
- **Machines: False “another omp process” notice** — When work starts from the other computer in a new chat, the chat no longer says the session is busy and no longer inherits the previous one's title. If you open a conversation mid-turn, earlier messages appear by themselves when it ends (R-MI-07).
- **Machines: Correct counts and open items** — A project tile counts the branches of every computer, files of a closed branch no longer show as “already open” elsewhere, and a scheduled task present on two computers counts once (R-MI-12, R-MI-13, IMP-011).
- **Machines: Reset tasks marked as missed** — A computer no longer judges scheduled tasks in another computer's queue using its own quota.
- **Machines: “Other machines” without duplicates** — In the branch list, that group only shows branches you don't have here (RAM-017).
- **Machines: No impossible menu actions** — Files on another computer no longer offer “Show in folder” and “Open in terminal”, which acted on this one (R-MI-06).
- **Machines: History stays current** — While you view a project on the other computer, its new sessions appear in the history by themselves.
- **Projects: Two folders of the same repository** — When both are in the bar, the project picker now lists both (R-MI-21).
- **Lab: Prototypes on the other computer** — A prototype created in a project on the other computer opens right away, and closing or reopening it applies to both. Update both computers (R-MI-06).
- **Agents: Automation assistant on the right computer** — For a project on the other computer, the assistant reads folders, uses models and writes scripts there instead of here (R-MI-06).
- **Machines: “Same project” across Windows and Mac** — Confirming it on one computer now counts on the other, without asking again. Update both computers (R-MI-44).
- **Queue: Same tasks everywhere** — The queue in the project popover shows tasks from every computer, and the Companion lists shared ones only once (R-MI-13).
- **Queue: Resets that passed while disconnected** — An “at reset” task delivered after it was due stays in the queue and waits for your choice, like timed ones. “Start now” also works from the other computer (R-MI-15).
- **Queue: Same path on two computers** — Two computers with the project in the exact same folder no longer mix up their queues (R-MI-15).
- **Projects: Reordering tiles** — A tile can be moved even while it shows the other computer's copy, and it stays where you put it (R-MI-12).
- **Machines: Conflicts on a computer that is off** — They no longer keep the attention signal on: it returns when the computer is reachable again (R-MI-11).
- **Machines: History after a move** — A session moved to another computer has one row for each, and each row opens its own (F29).
- **Machines: Branches that exist only elsewhere** — The full branch list also shows those that exist only on the other computer. They appear in the bar only if open there (RAM-005, RAM-017).
- **Machines: Deleted branches staying in the list** — If the link drops while a branch changes on the other computer, the branch list now updates by itself on reconnection (RAM-005).
- **Notifications: Shortcuts blocked after a notice** — After the first notice, Ctrl+Alt+K, Ctrl+Tab and the other global shortcuts stopped responding until restart. They now always work, even with a notice on screen (GRA-025, CMP-080).
- **Projects: Ctrl+Tab with the pointer on branches** — Ctrl+Tab and the other global shortcuts also respond while a branch card or the `/` and `@` suggestion list is open (TPR-040).
- **Notifications: Toasts that never went away** — After you closed a notice with the X, the following ones could stay on screen forever. The timer now always restarts.
- **Machines: Readable errors from the other computer** — When an action fails on the other computer you see the reason instead of “[object Object]” (R-MI-79).
- **Companion: Each project listed once** — With `#`, a project you have on several computers appears once, as in the project bar, and the task goes to this computer's copy. Moved or deleted folders no longer show up among closed projects (CPN-009).
- **Companion: Tasks for your other computer** — A task for a project you only have on your other connected computer now reaches its queue instead of failing (CPN-010).
- **Design: Even tooltip spacing** — Tooltips, menus and compact lists no longer leave extra space on the right when no scrollbar is needed (D8).
- **Queue: Auto-start with a chat open elsewhere** — An idle chat left open on your other computer no longer blocks tasks. The queue still waits if the agent is working from there, a question is pending or a message has just been sent, and it now tells you why it is waiting (R-MI-18).
- **Queue: Tasks on a new branch** — A task with its own branch now really starts: before, the branch was created and closed right away (R-MI-13).
- **Queue: Stable titles across computers** — Task titles no longer disappear and get generated again each time two computers sync. An edit to the text always takes precedence, and a title written by hand stays. Update both computers (R-MI-12).
- **Chat: Resuming without a reload** — When you resume a session, the latest messages stay in place while the rest of the conversation loads, instead of disappearing and coming back (RSE-008).

### Removed

- **Git: “New branch” window** — Replaced by the empty chat the + opens. The notice above the branch bar and the “Delete the branch?” question after a merge from the bar are gone too (RAM-029, RAM-032, RAM-036).
- **Chat: Warnings about pushes and sensitive files** — Studio no longer flags `git push`, deletions or edits to files such as `package.json`, and no longer adds a warning written by the smol model. Reply suggestions stay (Gate R40).
## [2.0.1] - 2026-12-28

### Added

- **Queue: Smart task preparation** — Choose a model and one of three preparation levels per project, on demand or on save. Allow access to files and conversations, compare the proposal with the original and choose suggestions before saving or running the task (CMP-083, CMP-084). <!-- mostra: settings/assistant -->

### Changed

- **Composer: New task** — In an empty chat, find the button below the centered composer. During a conversation it sits next to New chat. Press Ctrl+Alt+K to create a task or use the “…” menu to convert a message you’ve already written (CMP-080).
- **Queue: Editing and saving** — Click a row to edit it. Use `/` to select directives too. Esc, Ctrl+Enter, the close button and Back to chat save without confirmation, with an option to undo. Use Run to start the task (CMP-081, CMP-082).
- **Updates: Versions and news separated** — In the bottom bar, the versions always open the updates window; “N new” is a separate button that opens What's new (AGG-010).
- **Updates: Nightly numbering** — Nightlies now count from the latest stable: after 2.0.0 come 2.0.0.4, 2.0.0.5 and so on. If you have a 2.1.0.x, you first get 2.1.0.3, then the new ones, with no reinstall (AGG-011).
- **Queue: Confirmation in the menu** — When you delete a task with a right click, the confirmation appears in the menu itself, in place of the item (COM-019).
- **Companion: Real questions only** — An answer that ends with a question now appears among those to read, as finished work. Reply with free text or with the same suggestions you find above the chat composer (CPN-007).
- **Git: Clearer commands** — Below the main button you see what Git is doing, for how many seconds and how it ended. Arrows, counters, files and commits animate when they change, and errors can be dismissed (RAM-028).
- **Updates: Search in What's new** — You can type as soon as it opens, and the active field has a colored line below it instead of a ring (AGG-014).
- **Chat: Invoked skills** — The “Skill invoked” row is gone: only your message with the skill name remains, even when you reopen the chat (CMP-086).

### Fixed

- **Chat: Task description first** — In compact tool rows, the file or command uses only the space left after the agent’s description (ATT-004).
- **Machines: Error 500 when switching projects** — Returning to a project on another computer with files open in the editor no longer crashes Studio to a “500” page, and your chats stay open (R-MI-84).
- **Remote: Queue counted once** — A project open on several computers stays on a single row even right after Studio starts, so its tasks no longer appear twice. “Save as work” shows the same count (R-REM-17, R-REM-19).
- **Agents: Open subagent list** — In the bar above the composer, the open section has a neutral tint instead of a colored underline (VSUB-012).
- **Queue: Count in the bar** — The number at the bottom counts tasks once for projects open on several computers and no longer includes deleted ones (R-MI-13, R-MI-15).
- **Machines: Branch wrongly busy** — Work already finished on another computer, or an answer ending with a question, no longer stops you from starting a task on the same branch (R-MI-94).
- **Queue: Save notice** — “Task saved” closes by itself after 6 seconds; it stays open while the pointer is over it (CMP-082).
- **Queue: Task highlight** — On the home screen only the whole row is highlighted, not the text as well (CMP-081).
- **Composer: Menu margins** — In the “…”, role and model menus, items have equal side margins, stay on one line, and only one list scrolls.
- **Chat: Instant send** — When you press Enter the message appears right away and the field clears, without waiting for checks on the project and your other computers. If sending fails, the text returns to the field (CMP-085).
- **Git: Running commands after switching projects** — If you start a push, pull or another command and move to another project, you find it still running, or its result, when you come back. The commit message you were writing stays too (RAM-028).
- **Updates: Check again** — You can check for updates again even when one is already waiting, for Studio or omp. If a version newer than the downloaded one is out, Studio offers the new one (AGG-012).
- **Updates: Progress on other computers** — While Studio downloads on another computer you see its progress bar. That computer needs this version too (AGG-013).
## [2.0.0] - 2026-12-27

### Added

- **Updates: From 1.11 to 2.0** — How you follow work has changed, from the first idea to the pull request. In Studio Design you can try and compare the agent’s proposals before approving them. Follow browser tests and check replies in chat, then switch between tasks from the branch bar. To keep working across computers, update all linked computers: they must run the same version of Studio. To use Studio Remote on your phone, update the relay too.
- **Design: Studio Design** — Use `/design` to reopen the agent’s proposals, try prototypes and compare two versions side by side at the same scale. You can detach the view into a separate window. Once the agent checks the rendering, the design opens in the center. For each project, keep versions in Studio’s archive or in the repository, with the latest in a folder you choose. Studio adds no branches or commits to the project’s history. Versions also sync to the paired computer (SD-002, SD-004, SD-005, SD-013…015). <!-- immagine: assets/novita/design.webp -->
- **Design: Two agents on one design** — Two agents can work on the same design from different chats without overwriting each other’s changes (SD-021).
- **Design: Versions and location** — Recently saved versions move with the design when you relocate the archive. Each submodule has its own designs. Try interactive prototypes directly on the canvas (SD-004, SD-015).
- **Design: Add to chat** — Try a prototype's options and, with one click, the version, board and full state of the options go into the composer, with room for your feedback. The draft is not sent automatically (SD-019).
- **Design: Make interactive** — Ask to try a still board: a separate agent works on it, reading the project without changing it, and the chat stays free (SD-021).
- **Design: From approval to the app** — Once you approve a version, the agent lists what the app must have. You review it, exclude what you don't need and, when the work is done, see row by row what is there and what is missing (SD-009…011). It also suggests how to create or update `DESIGN.md` and `PRODUCT.md` (SD-023).
- **Settings: Meter style** — Choose whether quota, context and statistics appear as characters or solid bars (GRA-012). <!-- mostra: settings/appearance -->
- **Chat: Drawn SVGs** — An SVG block in a reply appears as a drawing; “Code” shows the source (GRA-017).
- **Settings: Studio usage** — See which Studio features you use and which you never do, over 7, 30 or 90 days: projects, several branches at once, files opened from the tree or mentioned by the agent, previews and prototypes, answers from the Companion and phone. Counts stay on the computer, without text or paths; you can turn them off or copy the summary for the agent (USO-001…009). <!-- mostra: settings/usage --> <!-- immagine: assets/novita/uso.webp -->
- **Chat: Follow a diagram's path** — On the whiteboard you can walk through a flowchart one step at a time, with the buttons or the arrow keys. At forks you pick the branch (ANT-015).
- **Chat: Last valid diagram** — If a diagram contains an error, the whiteboard highlights the line to fix and shows the last valid version in gray, if available (ANT-013, ANT-014).
- **Chat: Diagram errors** — The agent receives the error and the line to correct (ANT-016).
- **Agents: Why a subagent stopped** — Instead of the raw error the chat tells you the cause, the last successful step and the changed files, one click away. Subagents stopped for the same reason share one entry (VSUB-010).
- **Updates: One window** — Update Studio and omp together, here and on linked computers, with a single restart per computer. While downloading you see the real percentage and, if agents are working, you can ask to be told when they finish (AGG-001, AGG-006…008). <!-- immagine: assets/novita/aggiornamenti.webp -->
- **Updates: Readable window** — Updates and What’s New use an opaque background so the chat beneath them does not interfere with reading (AGG-001, AGG-004).
- **Updates: Other computers and what's new** — The same window updates computers running older versions or using other channels. Older versions may update only Studio. What’s New matches the proposed version, and network errors clear when the connection is restored (AGG-003, AGG-007).
- **Updates: What's new by area** — See what changes before updating; after the restart the bottom bar tells you how many changes there are. Filter them by area, search them and use "Show me" to open the setting described (AGG-002…005).
- **Updates: News in your language** — Switching language updates the news list right away, and `/changelog full` shows the history even with nothing new (AGG-004).
- **Chat: Browser path** — The latest browser screenshot appears in chat. Open path shows the full turn, with errors and screenshots alongside matching steps or separately if the match is uncertain. Studio masks values it recognizes as sensitive in summaries, not in raw code (BRW-006…008, 011, 012).
- **Chat: Report and repeat** — From a browser screenshot you can mark the spot to fix and send it to the agent, or prepare a request to run the same test again. The draft is not sent automatically (BRW-009, BRW-010).
- **Companion: Tasks in a closed project** — You can save a task to a closed project too: pick it with `#` and find it in the queue when you open it (CPN-002). <!-- mostra: settings/companion -->
- **Companion: Mentions and images** — The composers use the same `@` search as the chat and place images where you are typing. You can also attach screenshots to replies and enlarge the images in questions (CPN-006). <!-- mostra: settings/companion -->
- **Notifications: Mute a project** — “Mute this project”, in its tab panel, stops notifications until you turn them back on. Questions and results stay visible and counted (CPN-005).
- **Editor: Find usages** — From the editor menu or with Shift+F12, the tree shows where a name appears in the project, by folder and file. One click opens the spot, another takes you back (EDC-004).
- **Editor: Ask the agent** — From the editor menu you jump to the composer with the selected code already attached (EDC-003).
- **Chat: Names to double-check** — “Check” also points out new functions with no usages found and removed names still mentioned in the code, without using a model (EDC-005).
- **Chat: Check the answer** — “Check” under an answer compares what you asked for with what was done, and separates what has evidence from what is only claimed. One click takes you to the sentence, file or command. It uses a low-cost model only when you press it (CRI-001…006).
- **Chat: Evidence and unfinished work** — Reading a file alone does not count as completing a task. The list includes unfinished work from earlier turns (CRI-002, CRI-003, CRI-005).
- **Chat: Work list** — At the end of a turn you see items still open and items removed without being completed (CRI-005).
- **Projects: Project memory** — Journal search also covers decisions and requirements, recognizes earlier names and flags choices that are superseded, due for review or limited in scope. Agents check it before proposing a choice again (DEC-001…004).
- **Agents: Run from Hermes** — Start work from Hermes, or another MCP agent, and stay there: it passes omp's questions on to you and brings back your answer. The chat stays visible in Studio, marked “Controlled by…”; one click gives you control, and you can hand it back by asking the agent to resume. The agent also sees work you started. Requires the new “Lead conversations” permission (R-AGA-25…29). <!-- mostra: settings/agentAccess -->
- **Agents: Work that stays** — Agents' work keeps its outcome, previews and files after a restart and appears in a list that opens the conversation. The agent can choose the model role, read usage limits and tell apart projects with the same name. The configuration to connect it is ready to copy (R-AGA-30…36). <!-- mostra: settings/agentAccess -->
- **Agents: Subagent thinking** — With omp 19.8.7 or later, subagents can use a higher reasoning level than the main agent, up to the configured limit (OMP-05, SUB-009). <!-- mostra: settings/models/roles -->
- **Composer: Dictation** — In local chats, dictate a draft, check the microphone level or discard the recording without sending any text. Switching or closing the chat stops the microphone (OMP-06).
- **Chat: Handoff** — Save a local brief without calling the model or compacting the conversation (OMP-07).
- **Machines: Work running on a branch** — Follow the work already running on a branch and choose which run to continue if two starts conflict. If a message is unconfirmed, check its status or recover the draft within 24 hours without automatically resending it (R-MI-94–95).
- **Machines: Conflicting work** — If you close the notice without choosing, it comes back when a start is blocked (R-MI-94).
- **Machines: Pinned view and tray** — Pin the local column as previews arrive, compare files across copies without syncing them, and share files, text or photos through the temporary tray (25 MB, 30 minutes) (R-MI-96–98).
- **Machines: Work on another computer** — Studio marks the branch as busy while work runs on the other computer. A message that never started does not block it. Comparing copies reads only project files and flags unsaved changes (R-MI-94, R-MI-96, R-MI-97).
- **Remote: QR, alerts and capture** — Open a message on a paired phone with a single-use QR code, receive discreet alerts and allow individual phones to capture only the Studio window on macOS and Windows (R-REM-37–39). <!-- mostra: settings/devices -->
- **Machines: Diagnostics and moved folders** — Compare tools and versions without switching workstations. Relink a moved folder with separate choices for the project tab, history and queue, with preview and undo (R-MI-99–100). <!-- mostra: settings/devices -->
- **Questions: Cards and quick row** — Answer one question at a time or expand all, use the quick row for Yes/No, and vote on ideas with swipeable cards. Review and edit choices, attach notes and photos, or ask for clarification without giving consent. Pick with the 1–9 keys shown on each option; the active question stays centered as you move between questions. Recommendations are not preselected and sending always requires confirmation (ASK-015–031).
- **Questions: Enter and clarifications** — Enter selects Yes or No when the button has focus and advances from text fields. A clarification request stays separate from an answer (ASK-017, ASK-019, ASK-028).

- **Git: Git and history** — Git & history brings work, sessions and commits together with shared search, shows branch changes and keeps Pull and Push handy. Open Queue directly and find rules, skills and project documents in the `…` menu (RAM-023, RAM-024, RAM-027).
- **Git: GitHub Actions** — Follow GitHub Actions down to the failed job and step. Choose workflows and outcomes per project and optionally send alerts to Companion and Remote. Success and failure alerts are enabled for the OMP Studio project (RAM-025). <!-- mostra: settings/github -->
- **Chat: Resume the interrupted session** — In an empty chat, resume the last interrupted session with one click above the queue, without resending the request (RAM-026).
- **Remote: Save to queue** — Studio Remote: queueing is quick. In New work, "Queue work" saves with one tap (scheduling sits in the arrow next to it) and always asks for the project; from the chat, "+" → "Save as work", or holding Send, queues text, images, role and model without sending them. "Undo" removes the work and gives the draft back (R-REM-35, R-REM-36).
- **Remote: Work with photos** — “Save as work” with photos also works with two connected computers, lists show every project, and a deferred request can be cancelled. A preview of the QR link no longer uses it up (R-REM-17, R-REM-20, R-REM-35…37).
- **Lab: Brief from the main chat** — While the Lab agent waits for the brief, you can review and approve it (keeping the history or compacting), request changes or close it right from the main chat. The Lab agent resumes from your choice without switching chats or automatic approvals (R-LAB-09).
- **Machines: Session running elsewhere** — On startup, Studio announces and opens the restored project's active session on another machine, even if the connection takes a while (R-MI-91).
- **Queue: Merge into one assignment** — "Merge into one assignment" ends the prompt by asking the agent to delete the original tasks from the queue when the work is done, or once it has gathered what it needs from them. A switch in the editor removes or restores the request, which survives "Merge with…" (CMP-075).
- **Composer: Saved tasks in an empty chat** — An empty chat now offers the project's saved tasks under the full composer, with model, quick undoable scheduling, confirmed start and a topic board. Select tasks to reference, discuss or prepare them as one task with a cheaper model, without running it and keeping the originals queued (CMP-062…066).
- **Composer: Attachments in the text** — Redesigned composer: attachments and images become badges right where you type, with references by name or ordinal ("the second photo"), dashed slots to fill, short inline quotes and long collapsible quote blocks, and an attachment collection with rename, replace and undo (CMP-015…016, CMP-028…037).
- **Composer: Unified @ palette** — Unified `@` palette for files, folders, branches, commits, tasks, previews, messages and symbols, with `@ref:` references that also work over MCP (CMP-038, CMP-039).
- **Composer: Chat menu** — "Chat" menu in the composer with Prepare task, Request preview and Improve; when the toolbar is narrower than 960 px the modes move into it while role, model and reasoning stay visible (CMP-004, CMP-055).
- **Composer: Prepare task** — "Prepare task" opens the task over the chat without queueing it: it is saved or started only on an explicit action, and "Back to chat" brings text and attachments back (CMP-003, CMP-019).
- **Composer: Request assistant** — Optional request assistant: dictated commands ("save as task", "schedule at reset", model, reasoning, branch), classification of long messages and three-level rewriting with comparison; pressing Enter twice sends the text as is, and the “Always” rewrite setting includes short messages too (CMP-008, CMP-017…027, CMP-051…058). <!-- mostra: settings/assistant -->
- **Composer: Assistance while typing** — Text and controls stay in place while the assistant works. The transition from an empty chat to a conversation or the board is animated.
- **Projects: Assistant in the tab menu** — Right-clicking the tab and opening its three-dot menu give you the same options. Customize the assistant mode for a project or restore the global setting (TPR-043–046, CMP-054).
- **Composer: Drafts per project** — First-message drafts are kept per project and can be reopened from the list (CMP-010…014).
- **Composer: Photo editor** — Photo editor in the column: numbered points, areas, arrows, notes, crop and permanent redaction, with `@foto[name#n]` references in the text (CMP-045…048). <!-- immagine: assets/novita/foto.webp -->
- **Composer: Edited photos** — A photo changed in the editor stays within the sending limit, its notes also reach the agent as text, and numbers already mentioned never move to another point (CMP-047, CMP-048).
- **Composer: Screen capture** — Capture Studio, a region or a window from the composer or with a configurable global shortcut. The image goes to the visible chat even if you switch branches or projects. On macOS, Studio explains how to grant permission. On Windows, window captures exclude other windows and take up less space (CMP-049). <!-- mostra: settings/capture -->
- **Chat: Timeline and references** — Your request stays at the top right as you read the reply. Marks on the scroll rail preview messages and take you straight to them. Click references to open files, lines, previews, commits and settings. Quote and Copy stay available while text streams in (CMP-040…044).
- **Chat: Pinned request** — The pinned request leaves the first lines of the reply visible. The text lines up with the composer.
- **Models: Free models** — Enable the `free` role during setup or in Settings → Models → Free. Studio finds free models from OpenRouter, Kilo, OpenCode Go, FreeAI, Requesty and other providers, explains limits, privacy and regional availability, and tests each with a tool call. Use them for the `free` agent, individual subagents such as `scout` and `sonic`, or automations and background jobs (`free-auto`, with `tiny` as a fallback). The `modelRoles.free` chain needs no proxy. Studio removes models that stop being free or available and favors alternatives after errors or when quotas run out (FREE-001…032). <!-- mostra: settings/models/free -->
- **Models: Free models labels and saving** — The Free models setup step and sync preferences show their labels in English and Italian; pool edits are saved in the order you make them (FREE-031, FREE-032).
- **Models: Really free** — Trials that later bill per use stay out of the free group, and an excluded project never uses free models, not even for titles and suggestions. A newly connected provider is tested at once and no longer disappears on the next save (FREE-002, FREE-004, FREE-012, FREE-023).
- **Models: Free list from GitHub** — The list of free providers updates from Studio's repository; when offline, the one included in the app is used (FREE-030).
- **Git: Branch bar** — The bar shows Git branches, even those without a folder. Click to open a branch in the main copy when safe. Otherwise Studio opens it in a separate folder (worktree) and offers “Move to main copy”. Use “+N” to search local and remote branches and those on other computers (RAM-001, RAM-004, RAM-005, RAM-017). <!-- immagine: assets/novita/rami.webp -->
- **Git: Double-click rename** — Double-click to rename a branch without switching to it or creating a worktree (RAM-004, RAM-006).
- **Git: Active branch column** — The Git column is about the active branch: one primary action that follows its state (resolve conflicts, commit, publish branch, pull/push, create PR, merge), commits with an AI-suggested message and excludable files, a rebase-or-merge choice when the branch diverges, and Continue/Abort for operations in progress (RAM-009…012).
- **Git: Pull requests** — On GitHub, create a PR with an AI-suggested title and description, even after closing another PR or with a remote base such as `origin/main`. Studio distinguishes branches with the same name in forks and shows checks, reviews and merge queue status. For GitLab, Bitbucket, Azure DevOps and Gitea, it opens the creation page. You can also merge locally without switching to the base branch. After merging, choose whether to delete the branch (RAM-013…015).
- **Git: Compare with the base** — Compare a branch with its chosen base in the Git column, including new, deleted, renamed and uncommitted files. The file tree stays focused on navigation (RAM-007, RAM-008, RAM-019).
- **Agents: A branch for an agent** — `corsia_avvia` can assign an existing branch to a separate agent, even without GitHub. Switching branches in the same folder keeps the chat and moves the activity indicator to the checked-out branch (RAM-018, RAM-020, RAM-021).

### Changed

- **Design: One version per request** — The version list is a menu with titles and changed boards, no longer a column with every save the agent makes. It also applies to existing designs (SD-017).
- **Design: Boards in a grid** — You see all the boards together, with light, dark and variants next to each other. One click opens a board at a readable size and shows whether you can try it (SD-018).
- **Design: What you are trying stays put** — When a new version arrives, the one you are trying does not reload: open the new one when you want or place it alongside (SD-020).
- **Design: First choice for previews** — The agent uses Studio Design for mockups, prototypes and previews, following the current `DESIGN.md` and `PRODUCT.md` or the project's real style. `studio_preview` remains available as a fallback. Studio no longer creates `.omp/preview.md` (SD-022, SD-024).
- **Chat: New look** — Fewer boxes, more character: each turn opens with the time and a line that wears away, finished work folds into “Worked for…” and a wave of characters marks work in progress. Steps, incoming text and closings are animated (GRA-001…005, GRA-013).
- **Chat: Consistent cards and tags** — Code, changes, tables, diagrams, images and plans share one card; mentioned files, commits and tasks share one neutral tag (GRA-015, GRA-016).
- **Composer: Context on the edge** — The top edge shows the percentage of context in use. Click for details. Controls use text, and a dashed edge indicates Plan mode (GRA-006…009).
- **Composer: Subagents in one row** — One sign per subagent tells who is working, waiting, done or failed. The tray closes when the turn ends and stays open if a subagent failed (GRA-010, GRA-014). <!-- immagine: assets/novita/subagenti.webp -->
- **Projects: Quieter bar** — The active project is a tag in its own tint, the others have no borders. Quota shows the provider logo, meter and percentage (GRA-018, GRA-019).
- **Settings: Refreshed controls** — Buttons, switches, choices, notices and queue share one style across the app; with no project open you find the stone π (GRA-011, GRA-020).
- **Models: Commands from omp 19.8.14** — Settings › Commands and the `/` menu describe `/dose`, which adjusts neurons on compatible models, and `/text-tools`, with a warning about its risk.
- **Editor: Previews and designs as tabs** — Previews, designs and diagrams open as tabs next to your files: the tab bar always stays, you switch between them without losing your draft, the demo state or the zoom, and closing a tab takes you to its neighbor (ANT-018…021, SD-016).
- **Updates: Nightly numbers** — After 2.0.0, Nightly builds start at 2.1.0.1, followed by 2.1.0.2 and so on (AGG-009).
- **Agents: Final checks** — In new sessions, Studio asks the agent to repeat its final check only after a failure or another code change, and to check risky changes more thoroughly.
- **Agents: Subagent changes** — With omp 19.8.7 changes made by subagents appear immediately instead of waiting for the turn to finish (OMP-01).
- **Models: Roles** — Distinguish global roles, project overrides and new chat presets. When roles are stored in the session, Studio does not overwrite your global profile (OMP-02). <!-- mostra: settings/models/roles -->
- **Chat: Loops, goals and Plan** — Resume a native loop by entering the prompt to repeat, change the budget with `/goal budget` and use `/plan on` or `/plan off` without accidentally toggling Plan mode (OMP-03).
- **Models: Fast** — The control distinguishes your preference from the actual speed and explains when it cannot be changed (OMP-04).
- **Remote: New Studio look** — Studio Remote shares colors, typography and motion with the desktop. On your phone, send or stop a turn with the same button. Below 480 px, pick a role and model in bottom sheets, and you see turn status and subagents while typing. The composer and questions use 16 px text, project names use 17 px, and controls have a minimum 44 px target (R-REM-26, R-REM-28…34). <!-- immagine: assets/novita/remote.webp -->
- **Remote: Composer on phones** — Studio Remote on phones: the pill-shaped input matches the Send button, the composer stays above the keyboard, and there is more room to read the chat while typing (R-REM-04, R-REM-29).
- **Queue: Order and scheduling** — The queue measures tasks near the viewport first. Dragging shows the destination and saves the order only on drop; Esc cancels. You can also undo a schedule change from the row (PERF-018, PERF-019).
- **Remote: Previews from chat** — Studio Remote can open a preview from chat without the browser blocking navigation (R-REM-07).
- **Editor: Visible saving** — Controls, menus and selections respond at a consistent pace. Editor tabs show save progress and confirmation, and jumping to a line briefly highlights it (PERF-018).
- **Performance: Faster branch switching** — When you switch branches while agents are working, the chat appears first, followed by the file tree and open files. Studio reuses the editor instead of rebuilding it (PERF-020).
- **Performance: Lighter background agents** — Chats you are not looking at keep working while using less CPU time, as does the visible chat. When you return, all the text is already there (PERF-020).
- **Performance: Startup and Git reads** — At startup Studio loads only what it needs and prepares the rest afterwards. Git status is read once per change, even with many branches open, and with no active automations the automation engine pauses its periodic checks (PERF-020).
- **Performance: Smoother typing** — The editor avoids copying the file on every keystroke. Forms with attachments sync bursts of edits together while showing what you type immediately (PERF-019).
- **Remote: Focus in previews** — On phones, focus stays in the open preview and returns when you close it. Companion and Lab pause measurements in hidden views (PERF-018, PERF-019).
- **Questions: Question in the composer's place** — The agent's question takes the composer's place in the same frame, and goal, todos, subagents and queue live in the composer's top edge instead of a separate bar; no more zero counters.
- **Settings: Column order** — New default column order: Files, Agent, Editor (CMP-009).
- **Agents: Concurrent work** — Start a third agent without a confirmation prompt. Studio no longer queues work based on the number of active agents (RAM-002).
- **Performance: Fast project switching** — When you cycle through projects with Ctrl+Tab, Ctrl+Shift+Tab or the number jump while holding the modifier, tabs and chat follow every step, while the file tree, editor, Lab previews and Git reads start only for the project you stop on, when you release the key or pause for 350 ms. Projects you pass through no longer prepare anything, and meanwhile the tree and editor show neutral rows, never another project's content (PERF-017).
- **Composer: omp 19.7 commands** — Command catalog aligned with omp 19.7: `/modelpreset` explains that the preset applies to new sessions and adds `clear`.
- **Composer: omp /reload** — With omp 19.7.1 the catalog offers `/reload` to update context, optionally including subagents (`tree`) or keeping the cache (`keep`), instead of `/refresh` and `/reload-plugins`.
- **Lab: Edits allowed by the plan** — File restrictions in Plan and Lab recognize the new `edit` format and `apply_patch` changes wrapped in `<<EOF`.
- **Git: Branch names** — The branch bar shows names without redundant badges. Renaming a tab renames the branch; closing it keeps your work (RAM-003, RAM-006, RAM-019, RAM-020).
- **Git: Project summary** — The Git view of the project summary only shows status and points to the Git column.
- **Composer: Controls that stay put** — Chat design cleanup: changing the reasoning level or role no longer shifts the other controls, in narrow columns you can hover over the icon to read the role, and its menu shows the full model and reasoning. The reasoning popover is more compact (CMP-067, CMP-068).
- **Chat: Draggable rail** — In the conversation the scrollbar gives way to the tick rail, which now also has a draggable thumb: clicking the rail jumps to that point and the column no longer changes width (CMP-073).
- **Chat: Scroll marks on open** — Scroll marks update when you open a session or send a message without interrupting the conversation (CMP-073).
- **Composer: Text-sized badges** — Attachment, file and quote badges in the composer are as large as the text, and lines adapt with an animation instead of jumping (CMP-069).
- **Composer: Steady top edge** — The composer's top edge stays on one line during a turn; the agent status is a label distinct from the buttons, and all strips above the composer share the same shape and entrance animation (CMP-070).
- **Chat: Consistent cards** — Chat cards (questions, plan, goal, compaction, move) share title, buttons, badges and focus ring; truncated text shows the full content on hover, and icon-only buttons have a tooltip.
- **Chat: Compaction from the keyboard** — The compaction choice works entirely from the keyboard: Enter confirms the selected option, arrows and 1/2/3 change it; in narrow columns the options stack (CMP-072).
- **Questions: Notes and images** — The question form's note and image attachment sit on one discreet, keyboard-reachable row (CMP-074).
- **Machines: Nightly no longer stalls** — If the other computer is not available for the build, its part moves to the cloud after 10 seconds without an answer: the countdown is in the button. You can still wait, publish only your system or cancel (R-MI-37).
- **Machines: Diverging copies warning** — During automatic sync or an active session, Studio avoids temporary divergence alerts. When you start a new session, it also flags uncommitted changes (R-MI-93).
- **Chat: Shortcuts on macOS** — On macOS the shortcuts shown in chat use ⌘ and ⌥ like the rest of the app.

### Removed

- **Updates: Separate confirmations removed** — The questions about updating omp or Studio on another computer, the omp update window and its changelog window: everything is now in the updates window (AGG-001, AGG-007).
- **Git: "Open branch" removed** — The full branch list replaces “+ → Open branch”. Use “+N” to search for a branch (RAM-005).
- **Git: Automatic archiving removed** — After integrating an adopted branch, Studio asks whether to delete it instead of archiving it automatically (RAM-015).
- **Chat: Browser panel removed** — The old Browser panel and its allowed origins in Settings required an engine unavailable in omp. You can now follow the agent’s steps and screenshots in chat (BRW-006…008).

### Fixed

- **Lab: Prototype preview** — When you reopen a prototype, Studio can once again compile it and show the preview without the compiler failing to start.
- **Git: Files changed in a branch no longer vanish** — When you close a branch opened in its own folder, local files copied there and then edited are listed and deleted only if you confirm. The same applies when you reject the work from the review (RAM-015, RAM-016).
- **Queue: An unreadable file no longer empties the queue** — If `.omp/tasks.json` is damaged, Studio no longer overwrites it with an empty queue.
- **Machines: Safe alignment with older Git** — With Git 2.38 and 2.39, aligning copies no longer drops changes silently: Studio tells you when Git 2.40 or later is required (R-MI-71).
- **Agents: Custom journal documents** — If you map an existing document to the journal, annotating it does not commit your pending changes (R-MI-46).
- **Agents: Sensitive files protected** — In read-only mode an agent can no longer read `.env` and keys by adding a selector to the path, and in the Lab it cannot list folders outside the prototype.
- **Lab: Dates and previews** — Prototypes created in late February have the right date. If the preview does not start you see the error instead of endless loading.
- **Chat: Messages written during startup** — If startup fails, messages you already wrote are still sent or return to the composer instead of disappearing. A failed model change is now shown.
- **Agents: More reliable automations** — Answers and retries are no longer refused, waiting for your answer follows the duration you set, and a command with detached processes no longer hangs. In the wizard, filters are really removed and name and action are required.
- **Models: Quotas** — GitHub Copilot without usage data no longer counts as available for automations, and after a redemption you see the updated credit right away.
- **Machines: Correct state for each copy** — Two copies with the same path on different computers no longer show each other's Git state, and offline copies no longer trigger divergence warnings (R-MI-45, R-MI-74).
- **Machines: Correct device warnings** — "Key missing" appears only when the key is really missing, a disconnected phone no longer shows as online, and "Save" in Advanced also saves the server (R-MI-43, R-MI-56).
- **Remote: Quotas and questions** — The quota bar handles two accounts from the same provider. A recommended option is not preselected and answers always require explicit submission.
- **Git: Renamed files and accented names** — Commits and reviews show changed lines for renamed files too, and open files with accented letters.
- **Composer: Readable reasoning level** — Read the full reasoning level without scrolling. When space is tight, secondary actions move to the Chat menu and the toolbar can use two rows (CMP-079).
- **Chat: Stays at the bottom when switching branches** — When you return to a chat with a working agent you stay on the latest message, instead of finding yourself further up with “New messages” (PERF-020).
- **Editor: Saving after a branch switch** — After moving to another branch of the same project, “Save” and “Save all” always act on the files of the branch shown (PERF-020).
- **Chat: Click anywhere to write “Other”** — In the agent's questions, once “Other” is selected, a click anywhere on the option lets you type, and the focus box around the text is gone. In multiple-choice questions, use the check mark to deselect it (ASK-032).
- **Chat: Messages during compaction** — The indicator stays visible until omp finishes, without a false busy warning. Type while you wait and the message goes out when compaction ends. If you switch conversations, pending messages return to the composer instead of going to the wrong chat. Stop cancels without losing your text (CMP-076…078).
- **Chat: Export diagrams** — On macOS, "Export SVG" and "Export PNG" on the whiteboard now really save the file to Downloads and show its name (ANT-017).
- **Models: Exhausted limits recognized** — When ChatGPT or another provider says you reached the usage limit or ran out of credits, the card says so clearly and offers to wait for the reset, instead of reporting a generic provider error.
- **Agents: A stopped subagent is not an error** — When a subagent is stopped on request, the chat no longer shows it as failed (VSUB-011).
- **Models: Saved resets** — With omp 19.8.10 or later you can redeem a reset from Studio even when the account holds different kinds: the one shown on the card is used.
- **Chat: Aside** — With omp 19.8.11 answers no longer include agent instructions wrapped in `<inject>` tags.
- **Companion: Answers already read** — An answer you read in Studio no longer stays under “To read” until you press “OK” (CPN-001).
- **Companion: Rows that stay still** — Rows stay still while the pointer is on the list: new arrivals are counted separately and a question that was already closed is disabled in place (CPN-003).
- **Notifications: Questions already closed** — A question's notification disappears as soon as the question is closed, even if you answer from your phone, on macOS and Windows (CPN-004).
- **Editor: Menu in English** — In English, the right-click menu shows “Undo”, “Redo”, “Cut” and “Save” instead of “Cancel” and labels left in Italian.
- **Editor: Reading position** — When the agent changes the file you are reading and you have no local edits, you stay on the same function instead of the same line number, with a note about the shift. Undo keeps working (EDC-001, EDC-002).
- **Editor: Closing with changes** — Save, discard or cancel before closing one or more modified tabs. Tabs stay open if saving fails, and edits made during a write remain marked as unsaved (EXT-014, EXT-015).
- **Editor: Closing with Ctrl+W** — Closing an editor file with Ctrl+W no longer crashes the editor screen when another tab stays open.
- **Remote: Width, menus and notices** — Studio Remote: answering a question or coming back from a preview no longer widens the chat (R-REM-27); the saved-work notice no longer hides behind the chat; role, model and question menus follow the PWA language; some Inter glyphs are no longer blocked.
- **Chat: Bullets** — In answer lists the bullet stays on the first line when an item wraps.
- **Agents: Background subagents** — The composer tray shows subagents started in the background even when another window attached to the same session had turned updates off (CMP-071).
- **Composer: /loop menu fields** — Typing in the `/loop` menu fields no longer jumps the cursor back to the prompt.
- **Chat: Tool rows** — Tool and subagent rows keep duration, status and Stop button in fixed positions; a cancelled subagent no longer looks failed; durations and costs use the same format everywhere.
- **Composer: Clipped menus** — The `@`/`/` palettes, "Aside" and the loop menus are no longer clipped by the column edges and flip when space runs out.
- **Chat: Text in the right language** — Text that was stuck in English or Italian inside cards now follows the app language.
- **Editor: Files the agent mentions** — Clicking a file badge in an agent reply opens the file instead of just selecting the badge. Terminal links and `@file` mentions in tasks also bring the file tab to the front. On macOS you can click a badge in selected text without opening files when you drag to select.
- **Composer: Notices in one block** — Notices above the composer no longer stack as two separate tabs: the other machine's feedback and the copies strip form a single block. The copies strip's reason (which machine, how many uncommitted files) wraps instead of being cut off, and task queue messages say what happened ("Task queue updated on …").
- **Chat: Long chats** — Completed operations collapse into a single row in long chats. Timeline marks now take you to activity, code and answers to questions, and you can return to your reading position without streaming pulling you to the bottom (CMP-059, PERF-011).
- **Questions: Answered questions** — Expand answered questions to see choices, notes and photos. Quote a command without copying its log and select text while the response streams (CMP-007, CMP-040…044).
- **Composer: Photos in narrow columns** — Photos wrap in narrow columns. Click the suspended reply bubble to return from a task to the conversation (CMP-011, CMP-060…061).
- **Lab: Back to the main chat** — With a Lab prototype active, the first bar tab always returns to the main chat even if Git data has not arrived yet (RAM-022).
- **Agents: Subagents tray** — The subagents tray appears as soon as they start working, even if the initial subscription times out while omp is busy or after the chat realigns (VSUB-009).
- **Queue: Steady tasks while syncing** — Writing a task and choosing its model is no longer interrupted by synchronization with another copy: text, choice and screen stay stable; reloads and host summaries neither drop newly created work nor bring removed tasks back (R-MI-92).
- **Machines: Remote chat reconnects** — If a remote chat shows an ended session while the same lane is active on the other machine, Studio reconnects and restores the messages without starting a second agent (R-MI-07).
- **Git: Active branch summary** — The Git summary follows the active branch. In the project menu, X closes the lane without deleting its folder and “Review and integrate” stays separate (RAM-019, TPR-030a).
- **Git: No duplicate worktrees** — Reopen existing worktrees without duplicating them, including with remotes other than `origin`. On updated paired machines, closing and reopening a worktree persists on the machine hosting the project (RAM-020).
- **Git: Per-branch confirmations** — Each merged branch gets its own confirmation. Pushing no longer deletes remote branches, and a previous merge does not authorize discarding new commits (RAM-015, RAM-020).
- **Git: Delete a closed branch** — You can delete a branch even when its lane is closed but its worktree remains. Studio checks for local changes and asks for confirmation before deleting at-risk ignored files (RAM-015, RAM-016).
- **Git: Always the open project** — Git operations always act on the open project even when Studio was started with `GIT_DIR` set, no longer hang on a credential prompt or a stuck hook, and never integrate a branch during a rebase or cherry-pick in progress (RAM-016).
- **Git: Deleted upstream** — An upstream deleted on the remote shows as such instead of "Up to date"; projects opened in a repository subfolder show file status in the file tree.
- **Composer: Draft kept** — Chat keeps text drafts when switching to the terminal and back. Ctrl+Tab switches projects without picking a suggestion, and confirming a character during composition no longer sends the message.
- **Editor: File of the previous project** — Switching projects quickly, the editor no longer flashes the file of the project you left, and a slow read from a project you passed through no longer replaces the file of the project you stop on (PERF-017).
- **Composer: Text in the right chat** — If you were typing in chat when you switch projects, what you type right after goes to the composer of the chat you land on instead of the file filter (PERF-017).
- **Questions: Questions after reconnecting** — Pending questions work again after reconnecting, and a late answer no longer hides the next question (ASK-003, ASK-009, R-MI-07).
- **Machines: Switching machines** — When switching machines, a delayed open no longer steals the selection and an expired confirmation cannot authorize a new start (R-MI-11, R-MI-21, R-MI-62).
- **Remote: Chat, branches and work** — Studio Remote separates opening chat from expanding branches and work, counts replicated tasks once and identifies offline copies (R-REM-03, R-REM-17, R-REM-18, R-REM-19).
- **Remote: Drafts and reconnection** — Studio Remote keeps drafts per machine and branch, reconciles live chat with history and retries stalled connections. Retrying a start after confirmed creation no longer creates a second task (R-REM-05, R-REM-09, R-REM-20, R-REM-22).
- **Agents: Long replies to clients** — Hermes and other MCP clients receive complete long replies and can distinguish retryable reads from actions with uncertain outcomes. Reducing permissions also stops pending commands (R-AGA-04, R-AGA-05, R-AGA-14).
- **Lab: Edits after the brief** — With omp 19.5 or later (where file edits use the `@@:open` format) the Lab no longer blocks every edit after the brief is approved, Plan mode again lets `edit` change the plan file, the card of an edit in progress shows its file, and the end-of-turn note recognizes sensitive files that were touched.
- **Git: Local files kept safe** — When you delete a lane, Studio lists the files ignored by Git that would be lost and asks for confirmation. “Merge into…” stops before overwriting an ignored local file, such as an `.env` (RAM-014, RAM-015, RAM-016).
- **Git: Dialogs tied to their project** — Delete confirmations and the new-branch dialog close if you switch project, so they never act on the wrong one. If new commits reach the branch, Studio warns again before deleting it (RAM-015, RAM-017, RAM-020).
- **Git: Merge, push and conflicts** — A merge stops if the target branch is being rebased, Push updates the linked remote branch even under another name, and “Continue” spots leftover conflicts in large files too. An undone integration no longer allows the branch to be deleted (RAM-014, RAM-016).
- **Git: Git column after a branch switch** — The diff, suggestions and PR text no longer stay on the previous branch, while a commit message you typed is kept. Unticking a renamed file leaves it out entirely (RAM-008, RAM-009).
- **Notifications: Repeated and muted alerts** — After a network drop, GitHub Actions no longer notifies finished runs again. “Mute this project” also stops current alerts, and on macOS notifications follow the sound setting (RAM-025, CPN-004, CPN-005).
- **Editor: Unsaved changes** — A slow read no longer overwrites the open file, what you type while another tab loads is kept, and closing a project with unsaved files asks for confirmation (PERF-020, EXT-014).
- **Editor: Comparisons and “Find usages”** — Comparisons refresh when the file changes and no longer reopen on their own. “Find usages” also searches `packages/` and says when the list is incomplete (EDC-004).
- **Composer: Text typed while sending** — If you type while a message is being sent, the new text stays and the sent text goes away, with no risk of sending it twice. A resumed draft is no longer deleted by `/new` (CMP-010, CMP-026).
- **Composer: Attachments and references** — Renaming, replacing or restoring an attachment updates the badges in the text at once. The `@` palette shows commits, branches, symbols and photo points as soon as they are ready; a pinned selection stays until you remove it or send (CMP-028…030, CMP-038, CMP-048).
- **Chat: Commands and references in replies** — A command written in backticks stays readable and copyable instead of becoming a file name. Re-reading a long chat after compaction no longer shows an empty page (CMP-041, CMP-043).
- **Queue: Attachments and scheduling** — A task prepared from chat keeps its attached documents; titles and previews show only your text. After relinking a folder, a rescheduled task really starts (CMP-065, CMP-066, R-MI-100).
- **Agents: Disabled automations** — A disabled or deleted rule cancels everything that was waiting. If the model is unavailable the run stops at once with the reason, and a branch condition does not pass when the branch cannot be read (AUT-022, AUT-046, AUT-068).
- **Agents: Control from Hermes** — If you remove a permission or a project from a client, the conversation returns to you at once with its alerts. A client can grant file access only for work it started, and a Plan to approve is always brought to your attention (R-AGA-04, R-AGA-25, R-AGA-26).
- **Git: End-of-turn commit** — For projects on multiple computers, if the folder is busy while another turn starts, the earlier turn's work is no longer left out of the commit (R-MI-73).
- **Git: Lanes and cleanup** — A failed cleanup tells you why and the lane stays up for review instead of being stuck on “integrating”. “Bring to the main copy” also works on remote projects and skips archived lanes (RAM-015, RAM-020).
- **Git: Processes still running** — Studio does not delete a lane folder while one of its processes is still closing, not even on a second attempt (RAM-016).
- **Queue: Tasks saved together** — A task saved from Companion while Studio updates the queue no longer wipes the other window's changes (R-MI-15).
- **Companion: Replies per lane** — Reply drafts no longer leak between two lanes of the same project.
- **Chat: Small fixes** — A question preview no longer freezes after an error, headings inside a code block do not become plan sections, and switching session clears entries from the previous extensions.
- **Machines: Paths and waiting** — When you open a project from another computer the browser shows progress and errors, and “This computer” no longer opens a path from the other machine (COM-013).
- **Models: Drafts and selectors** — Unsaved model settings survive when you apply fixes or the file changes elsewhere. A deleted provider disappears from selectors right away.
- **Models: Connecting providers** — Setup shows the device code and “Reopen the browser” for the other providers too, and “Recommended” also applies the suggested reasoning to the plan role (SET-011).
- **Editor: Paths with # and parentheses** — Terminal links also open files with `#` in their name and go to the line for `file(42)` and `#L12-L15`.
- **Editor: File tree** — A refresh error is visible with “Retry”, and results from a cancelled search do not come back.
- **Agents: Automations** — The first commit of an empty repository triggers the rule, and a check error that has been resolved no longer lingers.
- **Remote: Sheets and actions** — Esc closes one sheet at a time, history retries machines that did not answer, and a command cut off by the network no longer hangs.
## [1.11.0] - 2026-12-12

### Added
- Resuming a session from the history reopens the files and the preview that were open when you left it, next to the tabs already open (none is closed; only a preview is closed, never the built-in browser or a diagram). Tabs that were already open become part of the resumed session's memory only once you use them, so resuming several times no longer piles up the tabs of other sessions. A session resumed in another lane or on another machine reopens no files. The memory stays on this computer, for the 200 most recently used sessions. (RSE-001…RSE-007)
- Settings → Agent access lets a local agent (Hermes first; an MCP adapter is included) queue work in the projects you choose, start it (in the project's main lane when it is free, otherwise in a new worktree), follow its status, questions and result, and get a PNG snapshot of its previews (the static HTML only when it asks for it), which it can also open in Studio's viewer. It is off by default, goes through a local socket only your user can reach, and each client has its own permissions, projects and revocable credential (256-bit token); confirmations and questions stay with you in Studio. Turning access off or revoking a client also stops requests already in flight: Studio no longer starts, queues or opens anything for them. macOS and Linux only. (R-AGA-01…R-AGA-11, R-AGA-13…R-AGA-19, R-AGA-24)
- In Agent access each client can have «All Studio projects, including future ones» instead of the list: new projects, closed projects Studio knows and the folders of the projects folder become reachable without further checks. Existing clients keep their list until you change them (with a confirmation, keeping the same credential). (R-AGA-20)
- With the new «Manage projects» permission a local agent can search, open or reopen, create (local projects only, no GitHub) and close projects without changing the project in front. Closing deletes nothing; if Studio would ask for a confirmation (agent working, unsaved changes, queue, automations) the project stays open and the decision stays with you. (R-AGA-21…R-AGA-23)
- The command catalog includes omp 19.4.2's `/sampling`: it shows or sets temperature, top_p and top_k for the current session only.
- The command catalog includes omp 19.4.10's `/perf [days]`: see where omp uses the most CPU and where it stalls the longest when performance sampling is enabled.
- Studio Wrapped, in Settings → Statistics, tells the story of your year with omp in animated chapters: active days, requests, tokens, and top models on this computer. The PNG postcard contains only totals, with no names or prompts. (WRP-001…WRP-004)
- Start confirmations another machine asks for a task (agents already working, local files to bring into the lane) now appear here too, with that machine's name and a «Confirm on ‹machine›» label on the queue row, and can be answered from here; if already answered elsewhere the question closes by itself. (R-MI-78)
- In projects present on several machines the queue shows where each task will start («On ‹machine›», «Auto → will start on …» in the task editor), the queue drawer shows one group per repository and the tile badge counts tasks from every copy. (R-MI-13)
- Automations of a project that lives on the other machine can be seen and edited from here but stay on that machine, which runs them; the header names it. (D-C3)
- Lanes working on the other machine show their state on the tile, and the agent's end-of-turn note arrives even when the chat is not open here. The same work open on two computers produces a single notification, and opening the tile clears it everywhere. (R-MI-24, R-MI-31)
- The Portalino Chrome extension's "Copy prompt and screenshot" pastes in one go: in the chat, Companion and task editor composers the prompt goes into the text and the screenshot becomes an attachment. From Word, Excel and Outlook only the text is pasted, as before.
- `/schedule` in chat opens a panel above the composer: the message stays parked and is sent in the same session after a delay, at a clock time, or when the usage window resets. If Studio was closed when it came due, it does not send on its own. If the model's window is used up, sending asks whether to wait for the reset or send now and use the fallbacks. The command can be pinned on the composer from Settings, Commands.
- The command catalog includes omp 19.3's `/ultrafast`, which toggles the Ultrafast tier on compatible OpenAI models; it can be pinned to the composer status line.
- Each subagent shows, under its name and activity, the provider and model in use, reasoning level, context usage and cost; it flags fallback models and automatic retries after an error. This applies to the tray above the composer, the chat trace and the transcript drawer, where the name is now the subagent's own and the agent type moves into the details. (VSUB-001…VSUB-008)
- In projects present on several linked machines the agent's work becomes a commit at the end of the turn, with only the files the agent changed and the message "Studio · ‹machine› · ‹chat›": it reaches the other machine on its own and merges automatically. Changes made by hand stay uncommitted. These automatic commits skip git hooks and do not ask for a signature. (R-MI-73)
- "Align all" in the copies strip: when copies cannot align on their own, Studio commits the pending changes of every free copy, exchanges them and, if git cannot merge them, hands the merge to an agent that resolves, verifies and commits. The merge task always starts on this computer, even when auto-start is on elsewhere, and a notice says why if it cannot start; the strip names offline or busy copies once the round ends too. (R-MI-74)
- The prototype preview has a "Browser" button that opens the same page in the system browser.
- A clone started from the project picker can be cancelled with "Cancel clone"; the half-created folder is removed.
- omp stays aligned across linked machines: when another machine runs an older omp, Studio asks "Update omp on …?" and, once confirmed, that machine updates omp and restarts as soon as it is free; when another machine runs a newer one, it offers to update it here. This also applies when a freshly updated machine comes back online. The computer detail in Devices shows its omp version and the update status. (R-MI-67, R-MI-68, R-MI-69)
- The Devices map shows which connections are in use, idle or unreachable and distinguishes direct links, the computer relay and Studio Remote. (IMP-009)
- In Statistics, compare omp usage one machine at a time or see a combined total for the same period. If a machine does not answer, Studio marks the total as partial. (IMP-010)
- The project panel lets you open files and previews already open on the other computer, without switching tabs automatically. (IMP-011)
- Previews and diagrams created by the agent on another machine open by themselves in the window you are using, in the right project, and the preview refreshes when the file changes; two created almost together are no longer lost. (R-MI-77)
- The status bar shows whether the project's machine is responding. The Machines panel distinguishes pending, confirmed and failed operations, and prioritizes a connection loss while you are working. (IMP-005, IMP-006, IMP-008)
- Before starting work on a shared project, Studio checks which copies are behind `origin` and lets you update them or continue anyway; on the first message the check arrives after the bubble and copies are checked in parallel. (IMP-007)
- "Machines" chip in the status bar: state of each paired machine, route and latency, last sync, copies to update, jobs and updates, animated while copies sync. (R-MI-49)
- The arrows on the tile of a project on several machines move while copies sync, and the preview shows when the last sync happened. (R-MI-50)
- Short notices when a machine comes back online or drops, when commits arrive from the other machine, and when a copy update is blocked, with the reason. (R-MI-51)
- Journal lines written on two different machines on the same day merge by themselves, without reporting diverged copies. (R-MI-48)
- Computers on the same network find each other and ask you to match six digits on both screens. Across networks, use a short code with a Studio Remote server or a full code that carries the relay address. (R-MI-53, R-MI-54, R-MI-55)
- The code to connect a phone to Studio Remote can be generated from the computer too. (R-REM-25)
- Browse remote actions in Settings › Devices, in each computer's detail page, and filter them by project. (R-MI-39)
- Run builds and tests on a paired machine in a separate worktree, with logs, cancellation, and artifact retrieval. (R-MI-36)
- In Studio, Mac and Windows can build the same Nightly in parallel. The machine that starts the build collects the installers and publishes once. (R-MI-37)
- Update the other machine with one click: it downloads immediately, then installs and restarts after active work finishes; an update that never reaches the restart has an outcome and can be retried. Progress and "Cancel download" also appear on the machine running an update requested by the other one, a package left for later is no longer replaced after fifteen minutes, and updater errors follow the interface language. (R-MI-10, R-MI-38, R-MI-64)
- If the machine key is missing from the keychain, Studio explains how to retry or create a new identity. Project link decisions are shared between machines. (R-MI-43, R-MI-44)
- Open the other machine's development server from a `localhost` link in chat or the terminal, or from the project panel. (R-MI-40)
- Open lanes from the same project on different machines, find them in one bar, and integrate them on their host machine. (R-MI-41)
- Use “Continue on…” to move an idle chat and its changes to another machine; the source remains available as read-only history. The source stays read-only until the destination is writable, so a destination that is already ahead or offline before receiving anything never leaves two writers; chats also move to a third copy and “Cancel” disappears when the lane switches to another chat. (R-MI-14, R-MI-62)
- Enable omp settings sync by machine and category. Pin roles that should stay local, and choose which version to keep when a file changes on both machines. (R-MI-42)
- With the other machine off you can add, edit and delete tasks in its projects' queue: they stay here marked "waiting for …", even after a restart, and go to that machine as soon as it is back, only once and in the order they were written. A task whose time has already passed when it is delivered stays in the queue and does not start on its own. Reopening Studio with the other machine off keeps its projects in the bar. Delivery is confirmed by the machine: a failed send is retried, and a queue for a closed project says so instead of retrying forever. Two deferred jobs for the same project no longer cancel each other; a transient error (project not loaded yet, queue file busy) leaves them queued and retries, and delivery resumes even when Studio cold-starts or the phone closes in the meantime. (R-MI-15, R-MI-11, R-REM-22)
- With several machines linked, notifications and the icon flash only reach the computer used last; if you have been away from all of them for more than 10 minutes they reach all of them. (R-MI-31)
- In Settings each paired machine shows when it was last seen, and machines not seen for over a month are highlighted. When you pair a reinstalled machine again, Studio offers to remove the old one with the same name instead of leaving it offline forever. (R-MI-29)
- When another machine does not answer, Studio says whether the relay is unreachable from here or the machine itself is; a machine that is off or asleep shows as unreachable within about a minute. (R-MI-30)
- Two copies of the same repository without an origin no longer merge on their own: Studio asks whether they are the same project or a fork and remembers the answer. A copy still using the address from before a GitHub rename stays merged with the other, and the project panel offers to update its address. (R-MI-32)
- Commits and uncommitted changes travel between machines in pieces, so large files get through as well (beyond 60 MB everything used to stop). Running out of disk space is reported with a clear message. (R-MI-33)
- The key that identifies this machine lives in the system keychain (Keychain on Mac, Credential Manager on Windows) instead of a plain file. When revoking a machine you can revoke it on all the other online machines too. (R-MI-34)
- Branches that differ only by letter case (`Feature` and `feature`) on two copies are not synced, because on Mac and Windows they would be the same: they show up among the diverged copies with both names. (R-MI-35)
- omp 18.22.2's Kiro provider shows its own name and logo, distinct from xKiro.
- `Ctrl+1` … `Ctrl+8` (`⌘1` … `⌘8` on Mac) open the project at that position in the bar, `Ctrl+9` the last one; holding `Ctrl` (`⌘` on Mac) for a moment shows a number above each tile. (TPR-042)
- `Ctrl+Alt+↓` / `Ctrl+Alt+↑` switch to the active project's copy on the next or previous machine, skipping offline ones. (R-MI-25)
- Copies of the same project on several machines sync through git, directly between the machines and without going through GitHub: each Studio reads the other's commits and the copy left behind fast-forwards on its own when the editor has no unsaved files and no agent is working there; uncommitted changes stay as long as the incoming commits do not touch them, otherwise the copy returns to how it was, without leaving a backup pending, and Studio says which file blocks it. Meanwhile the tile marks it "to update". Pulls are all-or-nothing and do not use the stash, line-ending differences between Mac and Windows no longer make a copy look modified, and a failed attempt no longer repeats forever. Studio never pushes on its own. A new symbolic link no longer blocks an advance, set-aside changes come back on their own only on the same branch, old-format backups can be restored on an already advanced copy, and a refused restore explains why in the dialog. (R-MI-26, R-MI-27, R-MI-61, R-MI-71)
- When you switch machine on a project with uncommitted changes, the changes follow the switch without asking: modified, new and deleted files move to the other copy, and on the source copy they stay recoverable in a snapshot Studio keeps in the repository, without touching the stash. A notice says how many arrived and "Undo" brings them back. The destination copy is not touched while an agent or the editor is working there, and if the link drops during the transfer Studio retries. Limit: changes that are already staged stay on the source copy. (R-MI-28, R-MI-63)
- When copies of the same project really diverge (new commits on the same branch in both, or uncommitted changes in both) a strip above the composer shows the summary, "Compare" to open Git and "Later" to hide it until the copies change. A copy that is only behind, or on another branch, does not trigger the warning. (R-MI-22)
- A project from another machine can be hidden from this window without closing it where it runs, and "Close project…" asks which machines to close it on, warning about working chats that would be stopped. (R-MI-20)
- The task queue of a shared project is a single one: creating, editing or starting a task on one machine shows up on the other right away, and tasks have no owning machine. Edits merge field by field — changing the prompt on one copy and the schedule on the other keeps both — and a task created elsewhere in the meantime is not overwritten; deletions travel with the queue and Mac and PC clocks that are not aligned do not lose the last edit, and fixing the text no longer rewrites the same task's options. A task revived by a 1.10 build stays queued on updated copies too, and starting a just-created task on another copy no longer reports "task not found". Limit: two copies of the same project at the same textual path on different machines are not yet distinguished in the queue (1.11.1). (R-MI-12, F19)
- The session history merges those of every machine into one list, with a badge saying where each comes from: resuming one from another machine opens the right copy. The badge only appears on projects present on more than one machine. (R-MI-12, F19)
- A task can ask which machine to start on: the choice is in the Task Editor and stays editable, with "Where auto-start is on" as the default, and the task starts there even when you launch it from the desktop. When the task is unassigned and the auto-start machine is off, "Start" falls back to the most recent online copy, this one first. (R-MI-13, F17)
- On a project present on more than one machine the queue auto-start can be on for only one of them: turning it on there turns it off elsewhere, even from another machine, and tasks start locally where it is on. Scheduled tasks follow the same rule; with that machine off the queue waits instead of handing over. (R-MI-13, F20)
- Below the composer you can see which computer the session runs on, when the project exists on more than one machine: clicking it picks the other copy and later chats start there. The switch is available when the turn is idle. (R-MI-13, F19)
- The same repository on two machines appears only once in the bar: copies are recognized by their GitHub `origin`, or by the first commit when there is no origin, and the tile names the other machines where the project is open. Lane counts include every copy. A chat or a task starts on the machine of the last copy used; on a project present on one machine only it starts there. (R-MI-12, R-MI-13, F18)
- Studio-to-Studio control: in "Settings → Devices" you turn on the link with your own relay, generate a pairing code and pair two computers; the device list shows which are online and with which permissions (Read always, Agents, Files and Git, Terminal), revocable per machine, and a machine without Agents or Terminal cannot read or write outside the projects. Off by default, no account and no mandatory third-party service. Paired machines must run the same version of Studio: a Nightly and a stable do not connect, and Studio offers to update the other machine. (R-MI-16, R-MI-17, R-MI-09)
- Projects open on the other instance appear in the project bar with a badge naming the machine they run on, dashed when that computer is not responding: chat, file tree, editor, Git, terminal and lanes work just like local projects; roles, models, quotas, attachments, previews and the Lab are those of the machine that runs the project, and paths follow its system. The project picker has one section per machine with the folders it knows, even those not open in the bar, and opening one opens it on the other machine. (R-MI-03, R-MI-04, R-MI-06, R-MI-07)
- Studio recognizes omp 18.20.2's `antigravity-cli` provider (Google Antigravity over ACP): the setup's Google Antigravity tile connects this provider instead of `google-antigravity`, which omp has paused; its models show the Antigravity logo, are included in role proposals, and automations treat them as a subscription rather than pay-as-you-go.
- The command catalog includes omp 18.20.1's `/commit`, which commits only the changes made by the agent and its subagents; it can be pinned as a chip or icon in the status line.
- Studio Remote: the PWA can be reloaded without closing and reopening it, by pulling down (installed app) or with the "Refresh" button in Settings.
- Studio works as an editor for external files: it appears in "Open with…" for text and code files, without becoming the default program, and also opens files chosen with `Ctrl+O`, dropped on the window or clicked as an absolute path in the terminal or chat. A file inside an open project opens in that project; the others go to the "External files" space in the top bar, with one chat per folder (the git repository root, if any) and an "Open folder as project" button. Tabs are restored on restart; closing the last external file hides the space and ends its session. (EXT-001…010, EXT-012, EXT-013)
- The editor notices when another program changes an open file: with no unsaved changes it reloads it keeping cursor and scroll, otherwise it shows a notice to choose between "Reload from disk" and "Keep mine". A deleted file stays open and is flagged; a file that can't be read right now (for example because the other machine isn't answering) stays as it is and the editor says it can't verify it, instead of treating it as deleted. Applies to project files and external files. (EXT-011)
- The editor previews Mermaid diagrams (`.mmd`, `.mermaid`) with the same views as Markdown: code, split and preview; invalid syntax shows the error. (EXT-006)
- The three columns can be arranged in any order, for example with the chat in the center and the editor on the right, or with the sidebar on the right: choose it in "Settings → Appearance → Column order"; it applies to every project. The sidebar and the editor keep their sizes when they move; in the vertical layout the sidebar goes right when it is last, while the editor and chat stack in the chosen order. (COL-001…008)
- One-command install on macOS, Linux and Windows: the script downloads the latest release (stable or Nightly), checks its SHA-256 and installs it without the Gatekeeper and SmartScreen warnings. On Linux it installs the AppImage in your home folder, with a menu entry and the `omp-studio` command, and automatic updates work without a password.
- Studio warns below `omp` 19.2.0, the minimum version for the agent's HTML questions. Chat remains available, and the setup's Engine step says "Update omp", because it installs the latest available version. (SET-010, SET-021, ASK-001)
- On Windows the setup chip in the top bar reports when Git Bash is missing, which `omp` uses for services, terminals and `!` commands, and explains how to install it; Studio sets the shell also for people who already had `omp` installed, writing it to the `config.yml` that `omp` actually reads.
- The first-run setup is a graphical interface: a window over the ruin with the pi, with an animated intro you can skip with a click, and the Engine, Providers, Model and roles, Appearance, Updates, Projects, GitHub and Summary steps. Providers connect from tiles with their logo: sign-in in the browser, or a small terminal for those that ask for an API key. The same terminal sign-in is in Settings → Models → Providers for API-key providers; the environment variable remains an alternative. For each role Studio proposes the latest version of the right family among the connected providers (for example Opus for the main agent, Haiku for quick tasks) and leaves an already configured role as it is. Leaving halfway resumes from the same step; those who prefer `omp`'s TUI open it from the footer. (SET-001…043)
- When the `omp` installation is broken (for example a link pointing to a deleted folder), Studio says so and offers "Repair" instead of starting over as on a new computer. When an essential piece is missing, the setup reopens directly on that step, without the animated intro. (SET-010, SET-020)
- Reloading the Studio window resumes the running chats where they were: the conversation rebuilds and the agent carries on, instead of starting a second `omp` on the same folder; a chat left without a window and never resumed closes after ten minutes. (R-MI-07, R-MI-11)

### Changed
- When you switch machines, the website’s stone π assembles above the source and destination names. The current step stays visible with animations off. (R-MI-81)
- Startup, projects, chat, files, the queue and settings now distinguish selection, hover and keyboard focus more clearly. The machine menu shows why a copy is unavailable. (R-MI-13, R-MI-62)
- Text stays visible as you switch projects or lanes. Dividers follow the pointer and save their position on release. Buttons and quick choices respond to presses and respect reduced motion. Long context menus stay open as you scroll or move through items with the arrow keys. (PERF-016, COL-005)
- Chat no longer scans the conversation on every keystroke in `@` search. Use arrow keys to navigate tabs, sorting menus and Automations. Companion and mobile view changes respect reduced motion. On mobile, the offline notice no longer covers project controls. (PERF-016, R-REM-02)
- Performance (PERF-003, PERF-005): project tiles, the Git panel and the file tree share Git state and refresh it when the repository changes, including from a terminal or external editor (on Windows also a branch or HEAD change), and after a fetch made outside Studio. Repeat reads no longer need to run all the same `git` commands. In a repository with more than 4,096 watchable folders Studio stops following them one by one and rereads the state every minute while the project is in front.
- Performance (PERF-004, PERF-006): between updated computers, Studio receives Git change notifications instead of repeatedly asking for updates. The heartbeat detects missed announcements and also carries the fingerprint of each project's Git state, so the safety check of the other machine's projects costs no requests; older versions still use periodic checks, at most every ten minutes.
- Performance (PERF-007, PERF-008): saved tabs are visible before projects finish loading at startup. The active session takes priority over the others.
- Performance (PERF-009, PERF-010, PERF-011): history reuses its index (a chat just created shows up even when you reopen the history right away), the latest messages can appear while `omp` reopens a session, and off-screen rows cost less to render.
- Performance (PERF-012, PERF-013): Studio previews work offline with their bundled libraries. In the Lab, edits reuse the compiler and refresh only the affected files.
- Performance (PERF-014): Studio checks usage less often when idle and still refreshes it automatically after a turn.
- Agent access: with «All Studio projects, including future ones» and «Manage projects» an agent also finds and opens a Git repository that sits inside a container folder of the projects folder (e.g. `Flowe/flowe-os`), not only first-level folders; worktrees and deeper levels stay out. A client without the «Read» permission gets only the job references and outcome back from enqueue, start and abort, not the summary, questions or previews. (R-AGA-20, R-AGA-22, R-AGA-04)
- A task started through agent access now goes, like those from the phone, to the project's main lane when no turn or delivery is running there, even if its session is open; a new worktree is created only when another agent is working there. If the main lane is stopped by quota, or its terminal holds text you are typing, starts from the phone and from agent access report why instead of opening a worktree, and auto-start waits. Two starts arriving together no longer both land in the main lane. (R-AGA-24)
- Switching machine from the indicator under the composer no longer leaves seconds without feedback: the columns are covered by an animated handover, two computers drawn in characters with a stream flowing from one to the other, and below it the current step (checking, carrying changes, opening, resuming the chat). When the move needs a decision the veil steps aside. With reduced motion the scene is still. (R-MI-81)
- Copies of the same project on several machines share the column widths: switching machine leaves the sidebar and editor where they are. (R-MI-80)
- Actions towards the other machine no longer leave silent moments. The «Machines» chip pulses while Studio waits on another machine and says which one, for what and for how long. The chat says «Opening the session on ‹machine›» while the session starts. The Git panel, model menu, «Open project» and the copies strip show «loading» with the last known data instead of a misleading empty state («Clean working tree», «No models found»). Starting a task, opening and closing projects, files, branches, Push, new lanes, confirmations, updates of other machines and Devices settings show at once that they started, and a double click does not repeat them. (R-MI-84, R-MI-86, R-MI-87, R-MI-88)
- «New chats on» in the project panel, the tab of a lane living on the other machine, «Already open» and resuming from history a session born elsewhere go through the same animated handover as the indicator under the composer and carry uncommitted changes along. (R-MI-85)
- When the other machine does not answer, a read stops within 15 seconds with «‹machine› is not responding» instead of hanging for minutes. A machine that is off or asleep shows as unreachable within a few seconds, and Studio reconnects right away after wake-up or a network change. Clicks go ahead of background syncs and checks. Command timings between machines are written to the timing log of both. (R-MI-82, R-MI-83, R-MI-89, R-MI-90)
- Studio no longer opens operating-system windows to ask, confirm or pick files: every question appears where the action starts. Deleting a queued task asks inside the row itself (also with `Del`). Deleting a prototype asks on its tab and says how many revisions and files will be lost. Switching Terminal ↔ GUI with live work asks under the switch, naming what is running. Local changes to restore appear at the top of the Git column. A lane or prototype that cannot be created stays as a red tab with the reason and Retry. Only notifications stay with the system. (COM-001…COM-010, COM-018)
- Continuing a chat on another machine opens a card in place of the composer: it says what travels and what stays, lets you pick the replacement model and shows the move's steps. If something prevents it, the card says what and offers the fix («Save all and continue», «Open in Git», automatic wait while the agent works). Outcomes that need a later fix stay in the chat as rows with the action to take. (COM-005, COM-007…COM-009)
- Attaching files, opening files with `Ctrl+O`, opening a folder as a project, choosing the projects folder, first-run setup, prototype export and uploads requested by a page in the browser use a Studio browser. It marks git repositories, has a typeable path and can show the paired machine's disk: outside project folders only with the Files permission, and folders only. `Ctrl+O` searches the project files. Dragging from the file manager still works. (COM-011…COM-017)
- Errors of the link between computers say what is happening and on which machine (permission off and where to turn it on, different version, revoked pairing, unreachable machine); the latest stays visible in Settings › Devices. A remote start with no answer times out within a minute instead of five and says the outcome is unknown. (R-MI-79, R-MI-76)
- After each Studio update download, the temporary installer folder keeps only the new installer and the one for the version in use, so you can roll back; older installers are deleted instead of piling up with every Nightly.
- The changelog and project documents (`docs/progetto`) merge line by line like the journal, in every project: two machines adding an entry at the same spot get both entries instead of a conflict. (R-MI-72)
- Expected errors (session closed, link lost, machine off, side commands timing out) no longer show up as yellow notices in the chat: they go to Studio's log, with a silent retry.
- Errors towards another machine now say, for example, "Windows unreachable" instead of the technical text with the machine identifier.
- A merge of the copies produces a single notice, the merge one. (R-MI-51)
- Global keyboard shortcuts no longer act while a dialog is open.
- Chats that are not on screen no longer listen to focus, visibility and file drag, and no longer receive subagent progress, which catches up when you return to the chat.
- Automations, the subagent card, step diagrams and the welcome screen use the theme's colors and sizes: they read well in light themes too.
- Studio is aligned with omp 19.4: setup and the command catalog follow the new version, Plan follows its prompts, the Lab keeps reporting its own problems to the agent and reading the tool documentation, and the generated settings use omp's new names for tool commands.
- Copies of the same project sync right away: when the other machine commits, when it comes back online, when you return to the window, when you open the project and when an agent finishes its turn, instead of at most once a minute. A failed round retries on its own and, if it keeps failing, a notice shows the reason. The advance also happens with the project's chat open and idle on the other machine, or with unsaved files in other projects. (R-MI-57)
- Commits that arrive on GitHub are applied on their own with a fast-forward, with the same safeguards as the sync between machines: no more "N commits to pull" to fix by hand. Studio never merges, rebases or pushes to GitHub on its own. An advance is not lost when the copy sync round holds the folder. (R-MI-58)
- The journal no longer conflicts: lines written on different machines, even uncommitted, are merged in every sync, pull or stash, and no longer end up parked in the stash. (R-MI-59)
- When two copies merge with changes only in the journal, changelog and project docs, the notice says "Journal, changelog and project docs merged with …" instead of "Journal merged". (R-MI-72)
- A journal modified by an agent is committed on its own at the end of the turn, that file only. (R-MI-60)
- Two copies with different commits on the same branch merge on their own when git finds no conflicts, with a single merge commit identical on every machine. With conflicts, the strip above the composer names the files and "Resolve" hands the merge to an agent with the task already written. (R-MI-61)
- If you switch machine while the agent is working, the switch is booked and happens on its own at the end of the turn, with "Cancel" under the composer. Before moving a chat Studio aligns the two copies by itself, even when the source copy is behind. Switching machine on an empty chat no longer asks you to wait for the turn to finish; when the switch is blocked, the message says what blocks it and on which machine, and a second click does not start a second transfer. (R-MI-62)
- When this machine moves to a newer Studio version, older paired machines update on their own as soon as they are free. The update dialog shows one row per paired machine, with its status and "Update". (R-MI-64)
- "Publish" no longer attempts a push GitHub would reject: if commits from GitHub are missing it offers "Pull and publish". (R-MI-65)
- Settings group omp, Studio and workspace preferences; Models, Roles and Providers open directly. Studio preferences remain local. (IMP-001, IMP-002)
- When pairing by code, choose whether to show or enter it. Studio shows when it contacts the server, when it waits for the other computer and whether pairing succeeded. (IMP-003)
- The Updates screen shows the version of paired computers and lets you request an update on the other computer. (IMP-004)
- When you move a file to Trash from the file tree, a red line crosses out its name and the rows below slide up. With reduced motion, the row disappears immediately. (FT-001)
- "Remote" and "Other instances" become a single "Devices" section in Settings. It has one name for this computer, one "Connection server" (the separate addresses stay under "Advanced"), the list of computers and phones with a detail page for each, and an "Add device" button. (R-MI-52, R-MI-56)
- Studio Remote shows a single list with the projects of every machine: a project open on several computers appears once, with the machines glyph, and opens on the copy waiting for an answer or on the one used last. Queue and history merge the copies, each task shows the machine it starts on, which can also be picked in New work; quotas are split by machine. When a machine is off its projects stay in the list and tasks queued for it reach it when it comes back. (R-REM-17…R-REM-23)
- In Plan mode the agent gathers its questions in one form per round, with the recommended option already selected, as in omp 19.
- `Ctrl+Shift+Tab` switches to the previous project, also from the composer, the terminal and the preview; lanes are cycled with `Ctrl+Alt+←/→`. (TPR-041, ANT-012)
- Project bar tiles show where the project runs with a text-free glyph instead of the badge with the machine name: a screen with waves for another machine, a crossed-out screen when it does not respond, one screen per copy when the project is on several machines (the one in use filled) and an amber ≠ when the copies diverge. The glyph no longer changes when the tile is clicked, and screen readers announce the machine. On light themes the amber of graphic marks is lighter, so it stands out next to the greys. (R-MI-19)
- A project's hover preview shows the machine it runs on first and, at the bottom, the other machines where it is available; the project panel has a "Machines" row that opens a view to choose which machine new chats and tasks start on and which one starts the queue by itself, and to copy each copy's path. (R-MI-23)
- The project picker is a single list for all machines, in three groups ("In this window", "Open on other machines", "Closed"), with each project's machines on the right and per-machine filters; a closed folder opens on the chosen machine. (R-MI-21)
- Internal calls between Studio distinguish their target machine and run there, never on the viewer's disk; calls the permissions do not allow are refused. (R-MI-06, MI01)
- Project tabs show a read-only preview on hover; commands open from the three dots or a right click in one stable card, with internal views, an always-visible close button, editable name and code, theme-derived colors and a path relative to the projects root. After reordering, the card stays still while the pointer is inside. (TPR-001…011, TPR-031…032, TPR-037…038)
- Project tabs in the top bar slide to their new place when moved with the project menu arrows or dragged, instead of jumping; with reduced motion the move stays instant. (TPR-039)
- The project queue shows the title, model with its provider logo and four compact actions: run, new worktree, edit and schedule. Runs stay in the background, with Ctrl/Cmd to follow; switch labels are clickable and child menus do not close the card. (TPR-012…017)
- Git in the project menu really switches the Main lane branch and downloads fast-forward updates with safety gates; Lanes and prototypes separates open and closed entries, opens worktree review and confirms deletion on the same row, showing work at risk and cancelling after five seconds. (TPR-018…030)
- Switching a chat from the terminal to the GUI clears the old conversation right away: while `omp` starts a loading state appears, then the chat rebuilds in blocks as messages arrive, with placeholders and a count of those still loading. The same applies when resuming a session from history.
- Saved quota resets follow OMP 18.18.7's per-window auto-redeem setting (5-hour, weekly and, for Claude, Fable): the usage card and panel show the rule for the window the reset applies to.
- The Windows installer has a dedicated screen with the animated ASCII ruin, the Windows light/dark theme, and options for the install folder and desktop shortcut; updates remain silent. The background grain stays still, without flickering, and the π still responds to the pointer and the installation. (IWN-001…011)
- In the HTML question form, the recommendation reads apart from the rest of the text, and the option the model already marked shows “Recommended”. Radios and checkboxes fill on state change; menus, dates and ranges are Studio controls. Once chosen, “Other…” becomes the row you type in.
- Agent questions use OMP's new HTML form: every section stays visible and editable before submission, with choices, numbers, text, images and diagrams, including in Companion and Studio Remote, and they always wait for explicit submission. From omp 19.2 questions show up with the form's images; with omp 19.4 Studio also draws Mermaid diagrams and yes/no cards. Two questions in the same agent message open one after the other: the second waits for your answer to the first. Each section offers “Add note or image”; minimizing the card or switching projects preserves the draft. (ASK-001, ASK-002, ASK-006…012, ASK-014)
- Studio Remote: added fluid animations across all PWA interfaces adhering to Studio's design system. Modal sheets and dialogs now slide down and fade out on close instead of abruptly vanishing; full-screen chat transitions with native-feeling mobile push/pop sliding; project branch and queue accordion sections unfold smoothly with synchronized arrow rotation; the slash command tray, cross-branch notice banner, offline banner and scroll-to-bottom button have dedicated enter/exit transitions; buttons, chips, and list rows provide subtle tactile press feedback. All transitions automatically collapse to zero duration under `prefers-reduced-motion`.
- The Companion, Queue and Remote control buttons move from the top bar to the status bar at the bottom, next to automations: the top bar stays free for project tiles.
- On macOS Studio is signed with its own stable identity instead of an ad-hoc signature, and automated builds use the same identity as local ones. On first launch of this version macOS asks once more for access to the keychain and to protected folders: choose «Always Allow», and later updates no longer ask.
- The macOS installer DMG window has a new look: a monumental marble π in an alpine landscape, with the π made of fine ASCII characters and a film-grain photographic finish. OMP Studio sits on the left and the Applications folder on the right.
- Aligned with OMP 18.19: todos no longer have the "blocked" status, which OMP removed. The tray, rows and chat traces show only pending, in progress, completed and abandoned; blocked todos from earlier sessions appear as pending, as OMP restores them.
- Clarification on the Browser Studio announced in 1.5.0: with the public `omp`, the live page, takeover and private mode are not available, because the runtime part they relied on was never published. Studio keeps showing the summary and screenshots of the `browser` tool's actions; the live version is being redesigned.

### Fixed
- Windows: Studio no longer opens empty console windows every few seconds while it refreshes the projects' Git state.
- Fixed two vulnerabilities in the library that sanitizes the HTML and SVG Studio displays (previews, agent question forms, Mermaid diagrams in chat).
- The `/slow` command card no longer suggests `/slow status`, removed in omp 19.4.2: check the state with `/session info`.
- On macOS Studio could quit abruptly while command responses were arriving, for example with the other machine connected: a system exception on a request the page had already cancelled closed the whole app instead of being ignored.
- A resumed chat always shows its history even when omp is slow to answer side commands: no more empty chat with "The chat did not finish opening".
- Reopening or switching chat while the history loads no longer mixes two conversations.
- An automatic compaction in the middle of an answer no longer makes the incoming text disappear.
- A task started while the chat is opening goes back to the queue if the chat closes, changes or branches; with Stop it is discarded.
- An answer to a question that already expired no longer lands on the new question, from the Companion either. (ASK-009)
- After a Stop, a late end of turn no longer triggers a notification, a heads-up or the turn analysis.
- Command automations tied to a project run again and no longer leave the project locked. (AUT-042)
- An omp, git or gh that stops answering no longer blocks quotas, provider checks, the automation scheduler or role suggestions forever: after the deadline the process is stopped.
- When a chat card fails to render, a row with "Retry" takes its place: the conversation and the text you were typing no longer disappear.
- Streaming stays smooth even in very long chats: the incoming answer, turn footers and todo rows are no longer recomputed from scratch on every frame.
- Closing Studio right after a change no longer loses settings and queues; if saving the settings fails, Studio says so.
- The "Configure" button for an unconfigured quota now shows up, from the Companion too.
- Bottom notices stack instead of overlapping, and an error that repeats shows up again.
- "Copy path", "Open in terminal" and "Duplicate prototype" give visible feedback even when they fail.
- The terminal notices by itself when its process exits, instead of staying on "running".
- "Install update" can no longer start twice at once.
- With the interface frozen, a second Cmd+Q or "Quit" from the tray after 10 seconds closes Studio anyway, shutting processes down in order. (AUT-054)
- The permission error of the system notification listener no longer appears at startup.
- The Doctor no longer reports a Git repository without a working folder as healthy.
- Studio Remote no longer disconnects by itself when you come back to the app after leaving it in the background, and reopens faster when reconnecting.
- On Windows Studio no longer closes suddenly without any message: a Tauri defect corrupted memory when the app worked across threads, especially with the link between machines active.
- After an omp update, "Restart application" really closes and reopens Studio: it used to reload only the interface, leaving agents and terminals on the old omp version. (R-MI-70)
- Closing a project in the main window immediately removes it from Unread in the Companion and closes its reader if open.
- Stop and its keyboard shortcuts remain available while chat waits for background work; when that work ends, Force stop disappears too. (ATT-003)
- With Studio closed to the menu bar or notification area, clicking its icon in the Mac Dock or the Windows taskbar reopens the window: before, nothing happened and you had to go through the system icon. (AUT-107)
- With omp 19, tool cards, the subagent tray and the activity line show the purpose of each action again: omp 19 turns it off outside the terminal, Studio turns it back on for chats, the Lab and automations.
- `/handoff` with omp 19 compacts the context in place with the handoff summary and shows the tokens saved: the chat is no longer emptied and the "new session started" notice no longer appears.
- Studio Remote again recognizes which models accept images: previously every model looked like it accepted them, even when it could not.
- In the quota popover, Refresh reloads usage and leaves the panel open.
- After you answer an agent question, the "The agent is preparing questions…" card no longer reappears below the chat and lingers until the agent finishes working.
- A preview screenshot comes back even when the page has HTML comments or external images: previously the capture failed and the agent got no image. (ANT-010)
- When replying to a chat from the Companion with command, skill or file suggestions open, Tab and Enter pick the suggestion as in the chat composer, the arrows move through it and Esc closes the list: Tab no longer moves focus to the send button and Enter no longer sends a half-written message.
- In the top bar, agent status indicators on Scratchpad tabs and free Lab drafts (working spinner, attention ring and finished ring) no longer overlap or crowd the ghost or flask icon, maintaining proper spacing.
- The Companion shortcut now also closes it when it is pinned as a widget, if its window is active; when it is open but in the background, the shortcut brings it to the front without replaying the opening animation.
- After force-stopping a stuck agent, "New chat" and sending a message reopen `omp` from the GUI, without going through the terminal.
- The chat no longer freezes during long commands with lots of output (for example an MSBuild publish): Studio drops the command execution trace that `omp` attaches to every update, which reached hundreds of KB per second, slowed the chat down and left it on "Running" after the command had finished.
- The editor also highlights files with an unknown extension by recognizing their first line, like VS Code: `<?xml …` (for example `.rli` files) becomes XML, `<!doctype html>` HTML, and `#!` scripts shell, Python or JavaScript.
- Pasting a message in Companion recognizes complete tags at once: `#project`, `@file`, a `/directive` or command, and a `!role` or model become the same badges as when you type them, including in the middle of the text.
- In chat, while Composer, Grok and the other Cursor models use tools, the reply written afterwards stays visible under those steps: it no longer appears only after reopening the session.
- Code blocks in chat are readable on the dark theme: before any file was opened the syntax colors came from the light theme and the text blended into the background.
- With the interface in English no Italian text is left: agent tools and results, `/` commands, Lab, automations, settings, quota notices, update errors, installation, Git, lanes and files, notifications and native windows, Studio Remote commands and push notifications. Backend and extension errors follow the chosen language, which can be changed without restarting.
- With the interface in English some text stayed in Italian: the "Open branch" section of the lanes `+` menu, Main in the concurrent agents dialog, the chat notice when a lane finishes and the empty page of new Lab prototypes (title included). They now follow the chosen language.
- Studio updates no longer fail with error 504 right after a new Nightly is published: the installer is downloaded from the file's stable GitHub address instead of the one tied to the release name.
- In chat, a turn still waiting for a background command or subagent no longer looks finished: instead of the end-of-turn footer it shows "Not finished: waiting for …" with the name of the running work, and a note that closing Studio stops it. The footer appears once the agent has really finished.
- Chat stays working when a background result restarts the agent during state synchronization: streaming no longer stops as though the work had finished. (ATT-003)
- In chat, if you scrolled away from the bottom, auto-scroll resumes by itself only while an agent is working and after 10 seconds without interacting with the project (chat, editor or preview), counted from your last interaction: reading a reply while looking at a preview or opening files no longer pulls you back to the bottom.
- In Companion, the rows under "To read" and "Working" no longer overlap: the project name and reply preview stay on their own lines, and the list scrolls when the items don't fit.
- The context panel shows "Instruction files" (AGENTS.md and similar) as their own entry with a translated label, as `/context` splits them out since OMP 18.18.9, instead of an untranslated row at the bottom.
- The `/mcp` command card no longer mentions searching the Smithery registry, removed in OMP 18.18.9.
- A preview card with only HTML/CSS no longer goes through React and Babel, which broke it with an opaque «Script error.».
- An automatic compaction that is interrupted or fails no longer shows up in the chat as successful: the row disappears and the error appears among the notices.
- Resuming two sessions from the history in quick succession opens only the last one you picked, and the lane stays busy until it is open: a queued task can no longer start on top of the chat you are resuming.

### Removed
- From the project popover only: terminal and external-editor shortcuts, “Close other projects”, and duplicate “New task”/“All queues” links inside the Queue view; terminal, editor, New task and aggregate queue remain on other surfaces. Removals confirmed on 2026-11-13. (TPR-034…036)
## [1.10.0] - 2026-11-05

### Added
- New Automations feature: schedule and run AI prompts and script commands triggered by calendar, Git events, or file changes across single or multiple projects. Includes a five-step wizard, read-only AI-assisted creation, draft workflow, dedicated run transcripts, output history, and multi-account quota protection.
- Native desktop presence: system tray (Windows) and menu bar (macOS) integration to keep runs going while the window is hidden, close behavior management, exit protection during active jobs, and optional launch on login. The first-close and exit-with-running-jobs dialogs follow Studio's style, listing active jobs and those waiting for an answer.
- Background jobs: a single queue in the main window generates task and session titles, maintains the history index, fetches projects from Git and checks for updates without opening their panels. "Settings → Background jobs" has the global switch, a toggle for each job, the model used by AI jobs and the quota floor below which subscription models stop.
- A bottom-bar icon shows running and pending jobs; its popover lets you interrupt the current job, pause or resume each job, run it now or stop everything.
- Lab and UI prototype previews show "Rendering preview…" while the new version loads, instead of a blank frame, and confirm with "Preview updated" once the update is ready.
- New "Settings → Statistics" section: API-equivalent cost, requests, tokens, cache and errors across every omp session over the last 24 hours, 7 or 30 days, with activity over time, the models used (share, cost, speed), projects by cost with the open one highlighted and the share of work done by subagents. When you switch range or new data arrives, numbers count from their previous value and charts and bars update with a smooth transition. "Full dashboard" opens omp's web dashboard with requests, errors, traces and tools.
- Lab: before building, the agent explores the project and prepares a brief with a short interview; comment on and refine it like a Plan, and Studio unlocks changes only after your approval. Then choose “Compact and continue” or “Keep the full context” without changing sessions; the same applies to free drafts and older prototypes without approval. (R-LAB-01…04, R-LAB-08)
- Lab: choose Faithful, Divergent variants, Flow or Free; variants compare the same data and operations with a distinct author for each proposal, and the brief follows revisions and handoff to Main. Screenshots of the real app remain optional manual attachments. (R-LAB-04…06)
- Prewalk: the status-line button and `/prewalk` open a card above the composer showing whether prewalk is off, armed (and which model it will switch to) or already switched. From the card you pick the target (a role such as @smol or @task, or an exact model) and the model “Repeat” returns to; the choice also applies to new chats and the terminal. `/prewalk <model>` changes the target for the current chat only (requires omp 18.14.0 or later). (PRW-001…005)
- Models → Roles: new “Per-subagent model” card. Turn it on and you can write in chat, for example, “use subagents with gpt-6-astra” and the agent spawns them on that model instead of the task role's. Only models already assigned to one of your roles, or the chat's current model, are accepted; you can narrow the list and cap the reasoning effort. When an agent has a fixed model in `task.agentModelOverrides` omp refuses the choice: the card points it out and lets you remove that override, with confirmation (requires omp 18.14.2 or later). (SUB-001…008)
- Studio Remote: "New work" starts from the text and follows Studio's queue rules: "Start now" uses Main when it is free, otherwise opens a new worktree, and "Add to queue" saves it to start yourself, at the quota reset or at a set time. Pick project, new worktree, role, model, reasoning, directives and images. (R-REM-09)
- Studio Remote: each project's queue appears under its branches. From the phone you edit a queued job in all its settings without truncating its text, schedule, move, delete or start it, also in a new worktree; prewalk and editor context stay as you set them in Studio. (R-REM-11, R-REM-12)
- Studio Remote: confirmations for starting a new worktree, too many active agents and local files to copy, can be answered from the phone too; answering on one device closes the question on the other. (R-REM-10)
- Studio Remote: the quota strip shows the providers in use; tap it to see every configured provider, as in Studio's popover, with the projects using them and the Refresh button. (R-REM-08)
- Preview rules: opening a project, Studio creates `.omp/preview.md` with a copy of DESIGN.md and PRODUCT.md (or a template to fill in) and shows it in Agent → Rules. You can give previews rules that differ from the product's without touching those two files; the agent reads it before creating a preview, uses the project's tokens, writes demo data in Studio's language and avoids generic decorations. (ANT-001…008, ANT-011)
- Agent previews now confirm the result: Studio renders them in the background and returns to the agent the outcome, JavaScript errors with their line and, on request, a screenshot. The agent no longer opens a browser or a server to check them. (ANT-009, ANT-010)
- In the agent's questions you can attach an image to your answer: "Attach image" next to the note, or Ctrl+V on the card. The screenshot is sent together with the answer, without writing a second message. (R-LAB-04)

### Changed
- Tool calls show clearer actions and expandable technical details. Waits distinguish ongoing work, received messages, interruptions and errors; names come only from available data, with elapsed time and access to subagents, without confusing the end of a wait with the completion of all work. (ATT-001…005)
- Session history uses a persistent local index and opens instantly even after a restart; titles of past sessions are generated without opening the history.
- The bottom-bar indicator unifies personal automations and background title generation, displaying the highest-urgency state, active occurrences, and waiting runs; internal maintenance tasks (history index, Git fetch, update checks) continue invisibly in the background.
- Automatic Git fetch covers every open project, not just the active one, and the Studio and omp update check repeats periodically. Toggles that used to live in other Settings sections are now under "Background jobs".
- The background processes indicator moves to the left corner of the bottom bar, matching the borderless styling and typography of the Studio and omp version buttons.
- Running automations stay discreet in the bottom bar: grey text and a still, dimmed mark, with no blue color or filled count bubble; you see it when you look there, but it does not draw attention.
- Studio Remote is designed for the phone: the home page shows one machine at a time and each open project only once, first those waiting for you, then those working, then idle ones; tap it to open the chat of the request or branch, or expand it to see branches, queue and history. The chat has a one-line header, the agent's steps collected in one row, a compact input that shows role, model and queued sending only while you type, and full-screen previews. On wide screens list, chat and preview sit side by side. (R-REM-01…07, R-REM-13…16)
- Background processes in waits and job checks show what they are for, in the agent's words, instead of only the command; with omp older than 18.15 the command stays (ATT-002).
- When omp reduces a bash command's output (from omp 18.16), the command card shows the filter used and the bytes before and after, for example "git 120.4KB → 3.2KB".
- Studio opens faster. The terminal, editor, Settings, queue, initial setup, and update and what's-new windows load in the background at the end of startup, so they are ready when you open them. The Companion window is created at the end of startup rather than together with the main window. Startup loads the queue and lanes of the active project only; the others follow right after.
- When idle, Studio checks the Git state of projects once a minute instead of every 2.5 seconds. Commits and branch switches made in the project folder are still detected immediately, while in worktree lanes they can take up to a minute.
- Long chats stay smooth while the agent writes: the conversation is no longer recalculated in full for every piece of text received, and agent messages reach the interface in larger batches, with less work for the window.
- Model settings, accounts, the task queue, previews and the Companion read and save files without blocking the interface. Reviewing a lane before integration runs its Git checks in parallel.

### Fixed
- "Ctrl+Tab" switches projects even with focus inside an HTML or Lab preview, without clicking the composer first; "Ctrl+Shift+Tab" also switches lanes from the preview. (ANT-012)
- Tavily and other search engines remain recognised in roles and fallback chains without false warnings about missing “web” credentials; catalogs distinguish search from chat, and counts separate affected models from assignments. (SAL-001, SAL-002, SAL-005)
- Provider settings and model warnings distinguish saved credentials from verified sign-in: Command Code reports when sign-in is required again, without mistaking network errors, exhausted quota or a single invalid account for a provider-wide sign-out. (SAL-003, SAL-004, SAL-006)
- In the quota popover, “Sign in again” starts the provider login directly from each account with disabled or expired credentials; closing it refreshes accounts and quotas.
- In projects with the journal enabled the agent starts right after you send a message: before, every turn sat idle for about 30 seconds before it began reasoning.
- Switching role from the composer (for example from default to smol) is faster: Studio no longer waits for the full list of available models, which took several seconds.
- Dragging the thinking slider sends only the last chosen level to the agent instead of one command per step: the level updates sooner and no longer slows down the commands that follow.
- With a chat or terminal open on a project, pull, Git sync, saves, file operations and branch switches are no longer rejected as "busy with an active automation" when no automation is running.
- Scratchpads now show the top-bar indicator when the agent is working, waiting for a reply or has finished, while keeping the ghost icon.
- A manual compaction started outside Studio, for example by an extension, shows up in the chat as "Compacting context" and reports the tokens saved when it ends; the session shows as busy while it runs (requires omp 18.13.3 or later).
- Project-linked prototypes receive the real project path and references to its files instead of searching only the empty scaffold: start from a project never opened in Studio without explaining its domain again or needing a previous chat. (R-LAB-01, R-LAB-07)
- Automatic notifications no longer show banners while you work in Studio, keeping the composer visible; on Windows, opening a project immediately dismisses its notifications even without clicking the popup. Badges and in-app indicators stay active.
- Lab: approving the brief no longer offers to switch model nor switches it; building continues with the model you picked, which you can change yourself at any time. (R-LAB-03)
- Arming or disarming prewalk no longer shows the same notice twice, in the label above the composer and in the chat: the state stays in the button and the card, and the chat only shows the moment the model actually switches. (PRW-006)
- In the Companion's global queue a task without a generated title shows "New task" instead of its full text, and the title is generated as soon as you save the task, without opening the project's queue in Studio.
- A Companion question card shows only the text the agent wrote after your last answer, even when you already answered other questions from Studio; the rest of the conversation, including your answers to earlier questions, opens with "Load previous messages" and folds back for the next question.
- A task saved from the Companion without a role or model gets the default task role and its model instead of having no role.
- In the quota popover, with several accounts on the same provider, "In use by" appears only on the account omp actually uses for each session instead of on every account of that provider. The quota chip also recognises the account during the first turn of a new session and in long sessions, without picking up the account of another session in the same project.
- Task titles start as soon as you save the task even while two or more agents are working: before, they stayed "waiting" in the Automations indicator until a lane stopped. (AUT-041)
- Chats no longer freeze while the agent writes large changes with `edit`: omp sent Studio the whole preview of the change on every token (tens of MB for a single file) and drained that backlog so slowly that the end of the turn, command replies and Stop arrived hours late, forcing you to reopen the chat and type "resume". Studio now asks omp not to send those previews, which it does not use.
- When a chat finishes, fails or runs out of quota, only automations with that trigger on that project start: before, every enabled automation started, including calendar ones and those for other projects. (AUT-014)

### Removed
- Studio Remote: removed the all-machines Inbox, the Inbox, History and Machines tabs, the global history, the fleet summary on wide screens, Approve/Reject from the list row, the Operational details view, "Continue lane" and "New chat on Main", and the new session in a branch. Questions and confirmations are answered in the chat, subagents and jobs are in the steps row, history opens inside each project. Removals confirmed on 2026-11-01. (R-REM-01…05, R-REM-09, R-REM-15)
## [1.9.0] - 2026-10-27

### Added
- Open “New task” from any panel with Ctrl+Alt+K, also shown on task creation buttons.
- In Companion, “OK” marks the displayed answer as read and closes its card without sending a message; new answers become unread again and pending questions still require an answer.
- Companion and the main window share the “unread” state: replying to or reading an answer in Studio closes the open Companion card, and “OK” in Companion also counts in Studio.
- Send a follow-up or a command from Companion directly to the conversation being read, without turning it into a new task.
- Open PDFs in the editor with a local preview, page navigation and zoom; an unreadable document shows an error instead of getting stuck on “Loading...”.
- Remember panel sizes separately for each project and Git branch and each Lab prototype, including after restart; smaller windows do not overwrite preferred proportions.
- Resize panel separators with the keyboard: arrow keys move by 10 px, Shift by 40 px, Home/End reach the limits, and Enter restores the default size.
- Cursor, OpenCode Go and Zen, Tavily, Devin, Z.ai, llama.cpp, LM Studio, Command Code, TokenRouter and xKiro show their own logos; icons are available offline and remain legible in light and dark themes.
- Recognize providers by their logos in quotas, AI Model settings, composer and task pickers, and model information across Studio, Companion and Studio Remote: Claude for Anthropic, ChatGPT for OpenAI and Antigravity for its provider, with a neutral symbol for custom endpoints.
- "Ctrl+Shift+Tab" switches to the active project's next lane, "Ctrl+Tab" to the next open project. To go backwards, use "Ctrl+Alt+←/→".
- The lane row's "+" also lists existing Git branches ("Open branch"): opening a local branch, a remote-only one or one already in a worktree created outside Studio turns it into a lane with the branch's real name. Integrating it does a fast-forward or a merge commit (no squash), removes the worktree and deletes the local branch; `origin/<branch>` is deleted on the next push from the Git panel, never automatically. Discarding it removes only the worktree and keeps the branch.
- The footer of each agent reply shows generation speed in tokens per second (excluding the wait for the first token), next to duration, model and cost.
- `/compact` and the "Compact now" button ask how to compact when the model reads images: Snapcompact (instant, no model call), Soft or Remote, with a one-click card. `/compact soft|remote|snapcompact` also picks the mode directly.
- Open Mermaid diagrams, SVGs and HTML/TSX prototypes from Studio Remote chat in an interactive preview: beside the conversation on desktop, full screen on phones.
- Mermaid diagrams in chat can be enlarged and projected onto the Whiteboard, with pan, zoom and SVG and PNG export.
- Agent replies can contain tables with search, sorting, pagination and CSV export, note and warning callouts (`> [!NOTE]`, `[!TIP]`, `[!WARNING]`…), metrics, tabs, collapsible sections, plan steps and before/after comparisons.

### Changed
- Companion 2.0 replaces the grid with a central reader and a sidebar for questions, replies to read, ongoing work, and the global queue; idle projects stay separate at the bottom.
- In Companion the central card opens only for a question or an unread reply, and closes manually or by itself once the question is answered from any window; idle projects no longer open empty cards. Questions use a neutral background, tell the agent's questions apart from reply proposals, always offer "Other..." and a note field, and render text with Intelligent UI, with the full message and earlier messages available.
- New requests captured in Companion stay queued until explicitly started, even in projects with auto-dispatch enabled; an explicitly chosen schedule is still respected.
- The Companion queue composer separates project, directives and role into removable badges outside the message: Enter inserts a line, Ctrl+Enter queues the task, and windows at least 700 px tall start with two lines.
- In Companion, the reply composer uses standard text size and suggests skills, @ and /; the composer's empty surface focuses the field and queue confirmations disappear after five seconds without interfering with subsequent additions.
- Companion shows projects by their full name instead of their short code (composer badge without “Queue”, Questions, To read, In progress, global queue); in the global queue the project status sits next to its name instead of under every task; the reading card and right-column entries animate in and out, including when a project moves between In progress, To read and Questions and when an answer is marked OK.
- The Companion queue groups tasks under collapsible projects, with a line from the project dot, bold titles, animated title-generation status and expandable text before starting.
- Companion cards remove redundant labels and “+” buttons; “Reply” floats over the text until the composer is visible, while questions show the full latest message using the GUI's own renderers and expandable complete history.
- Queued tasks move editing and scheduling below the drag handle, widen the content and split launch actions equally; badges distinguish assigned model names from the session model without changing execution.
- “New task” keeps its title until generation, groups scheduling and launch options in the Save menu, improves Save contrast, animates deletion confirmation and aligns model and thinking; Prewalk and editor context become fully clickable capsules.
- Before switching between Terminal and GUI with a live process, confirm that running work stops and in-memory state may be lost; Cancel leaves the session untouched.
- In the lane bar the "+" button for a new lane sits right after the last lane, no longer at the far right above the new chat button.
- The lane row is always visible under the project bar, showing just "Main" and the "+" when a project has no other lanes: switching between projects no longer makes the columns jump. Lane tabs animate in and out.
- While the agent is working, lane tabs show a spinning ring in place of the icon and the project tab's dot becomes a ring in the project's hue. The breathing amber stays reserved for "needs an answer".
- Project and lane tab status redesigned without a border ring: "needs an answer" is an amber ring breathing around the project dot (an amber badge on the icon in lanes), "finished" is the same mark in grey and still. No more muddy double border on macOS.
- Project tabs: on macOS the thick border after a click is replaced by a thin hairline.
- The "third concurrent agent" notice appears only when you start a task from the queue: creating or opening a lane from "+" no longer shows it.
- Switching project or lane now fades in only what changed, leaving fixed labels, the composer and the terminal still: new files in the tree, differing code lines in the editor, new tabs and the visible chat messages, in a 300 ms cascade.
- The FILE panel search has no box, separate background or focus ring anymore: the whole strip above the tree is the search field.
- Polished role and model popovers across GUI composer, Task Editor, and Remote: removed the explanatory footer from the roles menu with full visibility of all roles without scrollbars on standard windows and provider icon next to each model; in the model popover removed the focus outline from search with full-height input, collapsible provider sections with chevron toggles, restored context window icon in the footer legend, and added a recent models section sorted by usage with priority in search matches.
- Primary buttons redesigned: no more solid fill with a dark border on hover, but a soft tint of the theme colour with readable text (Git column Pull/Push, update modal, all dialogs).
- Studio's update dialog prioritizes the version and Markdown release notes without nested panels, with compact channel selection, collapsible technical details and simpler actions.
- The Git sidebar uses a compact header and card-free history: prominent file names, separate paths and expandable commits; sessions remain in the Agent panel.
- Settings → Remote control redesigned as cards with status, copy/open actions and a danger zone.
- Removed the "Icons & Visual Quality" section from "Settings → Appearance": the icon check now runs automatically (`npm run check:icons --strict`) before Nightly and release.
- MCP command examples include `/mcp reauth` to renew a server’s OAuth authentication without restarting the session.
- On touch devices, Intelligent UI adapts tables, tabs, metrics and comparisons to narrow screens, with easier-to-tap controls and pinch-to-zoom diagrams.
- Studio and remote control remove obsolete code and resources, reducing unnecessary work and shipped content without removing available features.
- The Studio window no longer shrinks below 1024×640, so accidentally leaving full screen keeps it usable.
- The Todo and Subagents sections above the composer start collapsed and animate when opening and closing.

### Fixed
- Updated interface libraries with known vulnerabilities, including the PDF.js flaw that allowed code execution when opening a malicious PDF.
- On Windows, saving settings, the task queue or the `omp` configuration no longer fails when the antivirus is scanning the file at that moment.
- In Companion, sending a follow-up reply immediately closes the answer card instead of displaying an awkward sent receipt beneath the agent's previous message.
- Questions and completions from other projects no longer replace the open reader: drafts and scroll positions stay in place, and a failed send does not erase the message.
- OpenAI and OpenAI Codex use the classic ChatGPT logo, without the Codex tile or gradient.
- OpenRouter shows its official logo instead of Cursor's.
- Settings → Models → Providers: adding a provider opens login immediately, closing the terminal refreshes the model catalog, custom providers validate and save without a global refresh, and removing a buggy account is immediate with fallback on historic aliases.
- Settings · AI Models: the number next to "Catalog" now matches the models actually listed for configured providers.
- In the quota popover, Google Antigravity's "Claude & GPT (shared)" limit now appears once per window instead of duplicated per family; credit balances (e.g. Command Code) show as a value instead of a 100% bar.
- The central Whiteboard no longer stays empty when a diagram is opened.
- Quick Preview updates automatically when the agent edits the file or invokes `studio_preview` again on the same path, without reloading unchanged content. Open React JSX/TSX components from the editor too; HTML documents with a lowercase doctype are recognized correctly.
- "Ctrl+Tab" now switches project even with the cursor in the composer or a text field, and "Ctrl+Shift+Tab" no longer changes the thinking level.
- Composer completions, including in Companion, keep the arrow-key selection instead of resetting it to the first row.
- In Studio desktop and Remote, selection, focus and drag rings stay inside controls, so scrolling bars, cards and lists no longer clip their edges.
- On macOS, "Restart and install" now reopens Studio by itself after the update, with no manual launch needed.
- Studio Remote opened from the iPhone Home Screen: the status bar has a solid colour instead of the blur that covered the chat title and buttons, and the composer reaches the bottom of the screen, with no empty strip below it, also with the keyboard open.
- On iPhone, long questions scroll to their answer buttons; chat and dialogs respect the keyboard, browser bars and safe areas, including landscape orientation.
- The relay build includes the dependencies and types required by chat diagrams and passes the PWA checks again.
## [1.8.0] - 2026-10-20

### Added
- Studio Remote’s Inbox brings conversations from all machines together: filter by machine and group by urgency or project, with side-by-side list and chat on desktop and full-screen navigation on phones.
- Browse past conversations on the web in read-only mode, with search and pagination, without interrupting or replacing the active session.
- Start a new chat by choosing its project and destination: Main, an existing lane or a new isolated worktree; interrupting a busy lane requires confirmation.
- Open remote chat details to follow observed progress, subagents and background jobs and manage the project queue, kept separate from conversation follow-ups.
- Results awaiting review synchronize between Studio and remote browsers: reading a visible reply marks it read on other devices without consuming a newer result.
- Attach files and images in remote chat using the picker, clipboard or drag and drop, including steers and follow-ups while the agent works. Files reach the lane's host machine; failed sends keep both text and attachments in the composer.
- Remote control (off by default): in Settings > Remote control you pair Studio with a relay you host on your own server and, from your phone or any browser, follow projects, lanes, agent questions, queues and quotas, account by account, of all your machines, each under its own name. From the relay's PWA you answer questions, start queued tasks after reading their prompt and handle quota blocks. No machine opens a port: Studio connects out. When a device is connected, the top bar shows it. The relay and its install guide live in the `relay/` folder.
- From remote control you now follow each lane's chat live, write to the agent (even while it works, as a steer or a follow-up) and stop it with Stop; create, edit, schedule, move and delete queued tasks; open project folders and create new projects, with a GitHub repository too. Push notifications tell you when an agent asks a question, finishes or runs out of quota, always naming the machine; on iPhone they need iOS 16.4 or later and the PWA added to the Home Screen. In Studio, "Other machines" opens your relay's PWA in a separate window with no access to Studio: the first time you pair it as a device.
- The remote control PWA now has Studio's look, with the colors of the theme you use in Studio, light or dark. A lane's chat opens full screen with the same elements as the GUI chat: collapsible thinking, tool groups with edit diffs and command output, todos, tables and copyable code blocks, a turn footer with duration and model. The composer is Studio's, with steer or follow-up while the agent works and Stop, and an agent question takes the composer's place. On wide screens the machine list stays on the left and the chat on the right.
- In remote chat (PWA) you can now start a new session with the "New chat" button in the header (or by typing `/new`/`/clear` in the composer) when the agent is idle; switch the lane's role, model, and thinking level directly from the composer chips with dedicated pickers; and see previews of slash commands and skills by typing `/` in the composer, with keyboard and touch autocomplete.
- Saved Codex and Claude rate-limit resets (`omp` 18.9.0) in the usage and quotas popover: count of available resets, expiry countdown, highlight for those about to expire and the `autoRedeem` state per account; a dedicated card asks for explicit confirmation before redeeming one when a limit is hit or expiry approaches.
- Settings > Models > Roles: "Fallback trigger" selector (`retry.fallbackOn`: `any`, `usage-limit`, `except-usage-limit`) to restrict switching to fallback models to quota errors only or to non-quota errors only, and an editor for "Extra context files" (`contextFiles.extra`, for example `AGENTS.local.md`) loaded alongside `AGENTS.md`.
- Settings > Commands with faithful fake composer preview and bottom palette: customize the composer toolbar and status line by dragging commands directly into the fake composer (or removing them with × or dragging out), with an available commands palette below. Layout changes update in real time in both the preview and the active composer with flip and scale animations. Default commands added in recent releases ("Side question" /btw, "Plan mode" /plan) now belong to the customizable catalog rather than being hardcoded.
- Full visual alignment across all Settings center tabs: the Doctor tab now shares the same section, card and row conventions as the other tabs with standard padding and responsive layout; restore defaults buttons added where missing.
- End-of-turn heads up: when something you could miss happens in a long turn (a test that failed and was not re-run, a change to dependencies, migrations or CI, a `git push`, a question that timed out unanswered, a choice the agent made for you), a small card with a single sentence appears just above the turn footer. Clicking the sentence jumps to that point of the turn, the X marks it as seen. The same sentence shows on the project card in the companion and in the system notification. The agent writes it with a new tool or, when it stays silent, the smol model summarises it from the turn's facts; when there is nothing to flag, nothing appears.
- "Branch from here" and "Edit and retry" in the "…" menu of each of your messages in the chat (also on right-click): they open a new session with the conversation up to just before that message, and with "Edit and retry" its text goes back into the composer so you can fix it and resend. Under each finished answer, "Branch from here" opens a new session ending with that turn. The original session stays untouched in the session list.
- Repeat (`/loop`) in the chat: the "Repeat" pill in the composer, or `/loop`, turns the composer into repeat mode with drop-down pills for the limit (rounds or time), the stop condition (until a command passes or fails, with "Try now") and what to do between rounds (continue, compact or start from a new session). Once started, the composer becomes the control panel: a segmented bar per round, a counter, the last check, "Pause" that takes effect at the end of the round, "Resume" and an immediate "Stop". Finished rounds fold into one line in the transcript, with the check result and the duration. `/loop 6 --until 'npm test' …` typed in the composer starts right away, with the same syntax as the Terminal. A paused repeat survives resuming the session, and while it is active the task queue doesn't start anything in that chat.
- Guided goal in the chat: with "Goal" in the composer, `/guided-goal [idea]` or `/goal`, Studio pins the goal down with five questions, one at a time (criteria, verification, cap, boundaries, stop), answered from a choice card that takes the composer's place, or by writing your own answer. A strip at the top shows the five fields filling in; a vague criterion like "faster" without a threshold is flagged. At the end the draft arrives as an editable card in the chat, and "Start goal" stays disabled while there are problems or the cap is missing. Once started, the goal lives in a fixed banner at the top of the chat with attempts, token budget, time and Pause, Resume and Stop; it pauses itself when the attempt cap is reached. When the agent is available, the questions and suggested answers adapt to the project.
- `/goal pause`, `/goal resume`, `/goal drop`, `/goal show` and `/goal <objective>` work in the GUI chat instead of reaching the model as text.
- "Branches" panel (`/tree`, or pinned in the composer): the tree of the open session with one node per message you sent, the active branch highlighted and alternative branches indented where they split off. Clicking a branch opens it as a new session up to its last message; a node's menu also lets you branch from before the message or retry it.
- The status lines and small panels that `omp` extensions show in the terminal now appear in the chat too: status as an entry of the row below the composer, text panels above or below the composer, with colors reduced to the theme's.
- The footer of every turn that changed files shows the `+N −M` balance of lines added and removed; a click opens the diff of the first changed file.
- When the agent has answered but is still working in the background (async subagents, background commands, queued messages), the row below the composer says so with "in background".
- Queue that starts when the quota resets: the clock on every queued task (and in the task screen) schedules it "When the quota resets", "Not before 19:00" or at a chosen time. The task starts on its own at the right moment even with auto-start off, as long as Studio is open; the reset time is read again and again from `omp` usage limits. In the queue a chip with a clock says when it starts and how long is left, the Companion shows the time on the row and the quota chip counts the waiting tasks.
- When a session stops because the quota ran out, next to "Switch to…" there is "Wait for the next reset": the session goes back to the top of the queue and resumes on its own at the reset, with the same work.
- If a reset or a scheduled time passes while Studio is closed, the tasks do not start on their own when it opens: a box asks whether to start them now or keep them queued.
- `/tasks` and the `project_tasks` tool show the schedule (`[al reset]`, `[dopo 19:00]`) and the tool accepts it, so the agent can put a task "at reset"; Enter in `/tasks` starts a scheduled task right away and removes its schedule.
- Plan mode in the GUI chat: `/plan` (optionally with the request text), the "Plan" pill in the composer or `Alt+Shift+P` (`Ctrl+Option+Shift+P` on Mac). The agent explores read-only, writes the plan and proposes it in a sectioned card where you can comment on, edit or delete each part and ask for changes. With "Approve and run" (`Ctrl+Enter`) you choose how to run it (keys `1`–`4`): a clean new session, a new lane with its own worktree, compaction or the full context, with the role you prefer; Studio saves a copy in `.omp/plans/` and shows every step of the handoff. "Save and quit" keeps the plan without running it and `/plan-review` reopens the review. The Terminal keeps `omp`'s own `/plan`; the Lab has no Plan mode.
- Side questions in the GUI chat (`/btw`): the "Aside" button in the composer, `Ctrl+B` or `/btw <question>` open a box above the composer where you ask a quick question about the session while the agent keeps working. The model answers without tools, the answer streams in the box and never enters the conversation. Follow-ups go in the same field, "History" (shared with the terminal `/btw`) reopens earlier topics, `Esc` closes it leaving a row in the tray with "Open", and "Use in message" puts the question and answer in the composer as a quote, which enters the context only if you send it. Needs `omp` 18.6.3 or later: with an older version the button does not appear and `/btw` explains how to update.
- Project journal: the agent keeps a monthly journal and five documents (purpose, usage, decisions, history, open questions) on its own and updates them when work is done, citing the session or commit each line comes from, without asking you to confirm. By default they live in `docs/diario` and `docs/progetto` and are versioned with the project; per project you can keep them outside git. If the project already has documentation, the agent uses it instead of creating a copy. Lines you correct by hand are not rewritten without telling you.
- New "Project" tab in the Agent panel: documents and latest journal entries, opening in the editor and "Ask the journal", a quick answer with sources that creates no session. The "Start the journal" button reads documentation, git history and past sessions; on a new project the agent asks you a few questions, one at a time.
- `/diario` command in chat: `/diario init`, `/diario aggiorna`, `/diario locale` or `repo` to move the files outside or inside git, `/diario <question>` to query it. The journal takes a single line in every turn's context; the rest is read only when needed.
- Lab: "Point and draw" replaces "Select". With **Point** (`Alt+I`) you click an element in the preview, Shift+click adds more to the same note; with **Area** you drag a box and Studio collects the elements inside it, grouped by component and source line. Each selection gets a number and an optional note and goes into a queue above the composer. On send the agent receives, for each element, the file and line of the JSX that rendered it, component, selector, classes and text, plus a single preview frame with the numbered boxes. Notes stay attached after every prototype change; if the element disappears the note is marked "outdated". Capture works on Windows, macOS and Linux; if it fails only the text is sent, with a warning.
- The agent manages lanes on its own, with a chat card for each step: it opens a worktree lane or a Lab prototype with a goal, tells you where they stand (running, done, blocked, queued) with the files touched, reads the summary left by the lane's agent, integrates, closes, discards and hands a prototype over to Main. It never uses git for this: Studio does it, with the same steps as the buttons. Beyond the limit of simultaneous agents the request is queued and starts as soon as a slot frees up.
- Before a risky operation the agent asks you "Risky operation, use a worktree?" with two buttons, "No, stay on main" and "Create new worktree": it waits for your choice and never creates lanes behind your back.
- A lane's agent, Lab included, reports when it is done and leaves a summary; the lane becomes ready for review and Main reads it without opening it.
- Always-on Studio log (`studio.log` in the logs folder, with the previous portion in `studio.prev.log`, surviving the restart after a freeze): launches and exits, windows and focus, project switches, `omp` session starts and exits, notices shown in chat, updates, JavaScript and `console` errors, backend panics, long tasks on the UI thread. When the interface stops updating, or when you click the same spot repeatedly or type without any field receiving the keys, Studio records what lies under the pointer, which element has focus, which dialogs are open and the state of the active project. If the interface freezes because an update keeps repeating itself, the log also names the part of the code that was repeating it. Open it from Settings > Doctor > "Open logs folder".

### Changed
- The prototype Lab leaves alpha and is always available: create and reopen prototypes from projects or the Scratchpad menu, and use `Ctrl+Alt+P` for a new free prototype without enabling an option in Settings.
- Refined bottom bar with crisp top border, tuned spacing and visual separator; semantic translucent update badges with subtle breathing pulse for Studio and OMP updates; smooth animated entrance and exit for badges and spinners without layout jumps.
- In remote chat on phones, the model picker is larger, with touch-friendly rows, search at the bottom and thinking always visible: only the model list scrolls, and the keyboard no longer opens automatically.
- On phones, model and reasoning level share a single icon-free “model · level” chip: its popover combines model selection with the reasoning slider below a divider.
- In remote chat, choose steer or follow-up from the menu next to Send, as in the GUI, without the switch taking up the composer toolbar.
- The remote composer uses the actual GUI components: badge editor with IME handling, roles, model search and popovers with capability badges, reasoning slider restricted to supported levels and attachment thumbnails. Context usage stays visible on phones and opens the same usage, cache and manual compaction panel; chat thinking, Markdown, code, diffs, output and turn footers share Studio's renderers instead of maintaining separate copies.
- The context panel highlights cache reuse for the next send: age of the last model call, cached share of input and estimated validity when omp reports a lifetime, including resumed chats. Cache warming is always visible with its configured mode and latest observed attempt; compaction stays manual and explains why cache expiration alone does not guarantee savings.
- Background job result cards, the subagent drawer and the `task`/`job`/`hub` tool views read the structured async job metadata of `omp` 18.9.0 (native status and child-agent identity): each job links to its subagent transcript even when the ID carries a collision suffix or the `<task-result>` envelope is missing.
- Fewer background processes: the top bar Git status is read with a single `git` command instead of five, Git and usage-limit checks slow down when Studio is not in the foreground and stop when it is minimized, and looking up `omp`, `gh` and VS Code no longer starts external processes. The difference is most noticeable on Windows with an active antivirus.
- Faster startup: `omp --version` runs only once, the `omp` update check starts after the sessions open, and the editor and diagrams load only when needed instead of when the window opens.
- Smoother chat on long replies: text and code blocks are updated instead of being rebuilt on every token, code highlighting follows the stream without chasing it, and a very long tool output no longer freezes the interface (beyond 2 MB or 20,000 lines it shows the beginning with a notice).
- Chats of projects that are not visible are no longer redrawn, terminals receive output in batches, and the breathing attention ring no longer keeps the CPU busy.
- Git operations and file searches no longer slow down the interface's other requests.
- The focus diagnostics log (`focus-trace.log`) is no longer written unless you enable it.
- The session goal is no longer in the tray above the composer: it is the banner at the top of the chat.
- With a goal active, or being defined, the queue's auto-start treats the chat as busy even between one attempt and the next.
- `/tree` in the GUI chat opens the "Branches" panel, like `omp`'s `/tree`, instead of the session list: the list stays on `/sessions` and `/resume`.
- `/btw` typed in the GUI chat no longer reaches the main model as plain text: Studio handles it with the "Aside" box.
- When the agent integrates a lane and there are conflicts, it no longer tries to resolve them: the lane is handed to you with the list of files and the review opens. A clean merge still integrates on its own.
- If you ask the agent to discard a lane with work that was never integrated, or a prototype, Studio deletes nothing and asks for your confirmation in its own dialog.
- The output of `omp` commands (for example `/computer`) shows in the label above the composer, like Studio's own commands, instead of as a "[comando]" notice in the chat.
- Previews in the agent's questions sit on a board above the card, at full width, instead of in a column next to the answers. The board is the negative of the theme (dark on light themes, light on dark ones) with the theme's accent; it shows the chosen option and, when you switch to another, only the characters that change flip over, like the flaps of a departure board. The eye on each answer shows its drawing without choosing it; drawings no longer wrap and shrink to fit the width, with "100%" to see them at actual size.

### Fixed
- Studio no longer freezes when a chat finishes with an unread result: restoring window focus or selecting a tab no longer conflicts with the reply's read state.
- Chat keeps updating after each tool round within the same run: subsequent messages and tool calls are no longer discarded while Studio shows “Running”.
- Aligned unit test assertions for the "Other machines" window with the language query parameter (?lang=it).
- After an agent run finishes, the GUI chat properly restores the composer and send states: fixed a race condition in omp reconciliation that left the session in a streaming state, restored comprehensive typing event handling in the contenteditable editor, and eliminated visual placeholder overlap with typed text.
- In Model Settings, opening via navigation or shortcut and saving a custom provider no longer wipes existing custom providers from `models.json` and `models.yml`.
- The themed context menu no longer intercepts right-clicks inside modal dialogs, restoring native cut/copy/paste and preventing accidental dialog dismissals from backdrop click-through.
- Sending a prompt after an unexpected `omp` exit or crash automatically restarts the session instead of silently dropping the prompt into an emptied composer.
- In the remote control PWA, the header and composer bar respect iOS safe areas to prevent overlap with notches, the Dynamic Island and the Home indicator.
- Tapping push notifications for agent questions or quota blocks now routes directly to the corresponding lane's chat.
- Reloading a historical session view in remote control waits for the WebSocket connection before requesting history, preventing permanent load errors on refresh.
- High-priority push notifications (agent questions and quota blocks) are no longer dropped by the device rate limiter after a lane-finished notice.
- On remote control WebSocket disconnections, pending client commands reject immediately instead of hanging the interface for 30 seconds.
- 50 MiB attachment uploads renew their expiration with each received chunk, preventing timeouts on slow or mobile connections.
- Remote control modal sheets (Settings, Project, New task, Task detail, Codes) now close properly on Escape key press.
- Fixed the project "finished" state flicker between intermediate turns of the same run and cleaned up closed GUI session states to prevent desync with the terminal.
- When an agent process exits unexpectedly on macOS and Linux, its entire child process tree is terminated, preventing orphaned background jobs or held ports.
- Resetting General settings to default now persists the cache warming mode to `config.yml` immediately.
- Remote control native commands handle missing or uninitialized configuration safely without panicking the Rust backend.
- Studio's composer and notifications no longer produce Svelte 5 type errors after moving type declarations into `<script module>` blocks.
- The remote chat composer uses text of at least 16 px on phones and touch devices to avoid automatic zoom when you start typing, without disabling manual zoom.
- “New chat” in remote control stays available even when the agent still appears busy: after confirmation it interrupts the previous execution and opens a new conversation, without getting stuck on stale running status.
- In the remote control PWA, multi-question agent prompts are answered one at a time, with steps and a review before sending as in Studio; choices no longer reset on every machine update.
- The remote chat and question cards no longer show the context Studio appends to the prompt for the model (`[Source Hints]`, `[Git Context]`, `[Editor Context]`): you only see what you wrote. The same applies to recent messages in the Companion.
- The remote chat groups a working step's tool calls into a single group again, as in Studio, instead of showing a row of "1 call" groups.
- "Other machines" no longer freezes Studio when the window opens (macOS and Windows).
- Resuming a session from the GUI chat's Sessions list now actually opens it: previously, while closing the current session, Studio restarted a new one and the chosen session was silently ignored. The same applies to Retry on a task stopped by a quota limit.
- The context breakdown loads from the status-line control too and no longer disappears when category estimates differ from the provider total; loading, errors and unavailable details are explicit, with Retry.
- The queue's automatic start no longer launches tasks one after another: it waits until the agent has really stopped (not just paused between two tools, during a retry or a compaction, or right after receiving the previous task), until no messages are queued in `omp`, and until the quiet lasts a few seconds; before starting it checks the state with `omp` again. In the terminal it waits until `omp` has actually started the task it just sent.
- The "finished" notice and the automatic start of the next task wait until the agent has really finished, background work included, instead of firing at the first answer (requires `omp` 18.8; with earlier versions the previous behavior stays).
- A provider error at the end of a turn (for example an overload or a limit) now shows up in the chat with the provider, HTTP code and whether you can try again.
- Extension notices keep their level (warning, error) instead of always showing as information.
- Reply suggestions above the composer no longer show on a fresh chat with the start screen: they appear only after the agent has replied.
- Studio no longer burns CPU continuously while idle: for every session without a pinned account, the account lookup repeated endlessly, scanning every session on disk (over 150% CPU on Mac).
- A goal created in the GUI chat continues on its own, one attempt after another, as in the terminal: it used to stop after the first turn.
- `/fork` in the GUI chat now really copies the session, history and artifacts included, and continues on the copy: it used to open an empty chat. If the agent is working or waiting for an answer, Studio says so and leaves everything as it was.
- An error in one panel (editor, chat or sidebar) no longer freezes the whole Studio interface: the panel shows the error with “Retry” while the rest of the app and the agents keep running. Before, Studio stayed on screen but stopped reacting to clicks and keys, and had to be restarted.
- Opening a file in the editor after a failed open, or after a layout change with no file open, no longer crashes the editor and freezes Studio.
- File links in agent messages also open files with special characters in the name (for example square brackets or spaces), instead of looking for the URL-encoded name and not finding it.
## [1.7.2] - 2026-10-07

### Fixed
- 1.7.1 was never published because of an error while building the installers: 1.7.2 contains the same changes.
## [1.7.1] - 2026-10-07

### Added
- When the agent writes an SVG file you see it as an image, and a Mermaid file (`.mmd`, `.mermaid`) as a diagram, right below the tool-call group: the preview stays visible with the list collapsed and follows the theme.
- Status line below the composer: fast and slow mode (one at a time), prewalk and the account usage limit (slow lane or wrap-up allowance, with the reset time), with the session cost on the right. Only what can be used shows up: fast and slow only if the model supports them, prewalk only if `@smol` is configured and the active role isn't already smol. The outcome of the last prompt-cache warming is in the context panel, and a dot on the ring shows while it's running.
- When there is a goal (`/goal`), the tray above the composer shows it with status, tokens used, budget and time, with Pause, Resume and Delete.
- Each running subagent can be stopped on its own, from the tray or from its transcript panel, without interrupting the session; from the panel you can also send it a message.
- The session cost includes what subagents spend, with a "Session · Subagents" breakdown in the context panel and in the cost tooltip on the status line.
- "Cache warming" setting (Settings → General): off, only while running, or also between turns; it applies to every session, including those already open.

### Changed
- The message queue is `omp`'s own: pending steering and follow-up messages appear as chips you can edit, remove or send right away as steering; Stop puts messages still in the queue back into the composer, next to what you are typing, with their attachments. `Alt+↑` on an empty composer takes back the last queued message.
- The agent's questions arrive all together and are sent with a single answer; when `omp` withdraws an expired question, the card closes with a notice.
- Removing an account in Settings goes through `omp` when a session is open, so that session stops using it immediately; if another valid credential remains (for example an environment variable) it is pointed out.

### Fixed
- Resuming a session whose model is no longer available no longer closes the chat with an error: Studio reopens it with the default role's model and says so, or lets you pick another one.
- When the same session is also open in a terminal, `omp` continues in a new file: Studio follows it, tells you, and reopens it from there with its title.
- Prompt suggestions sit above the todo, subagent and queue tray, which stays attached to the composer, and take a single row: those that don't fit are reached by scrolling with the mouse wheel.
## [1.7.0] - 2026-10-07

### Added
- Isolated work lanes on the same repository: a second agent works in a sibling worktree on an `omp/lane-*` branch, with its own conversation, while Main stays your tree. The lane row appears under the project bar only when there is at least one lane besides Main; the "+" button creates worktrees and reopens closed lanes, and so does the project popover. Switching lane realigns files, Git, editor and agent together; a question in a lane you are not looking at does not steal focus but makes its tab pulse. The `bin`, `obj`, `.vs`, `packages` and `node_modules` folders are not copied; local files needed to run the project (`Parametri.ini`, `.env`) are copied only after confirmation and never end up in the lane's commits.
- Starting tasks in lanes: clicking a queued task starts it on Main when Main is free; when it is busy Studio offers an isolated lane (or "Force in …" the open lane), and Shift+click opens one without asking. Automatic starts keep at most one lane open on their own and, from the third concurrent agent, a notice lists the models and processes already running.
- "Review and integrate": a diff against the target branch with added and removed lines and the commands actually run, then a single click brings one squash commit onto the branch, closes the lane's session and removes worktree and branch. The agent can run the same procedure with the `studio_lane_integrate` tool; in the chat a card summarises commits and files with "Undo integration", which moves the branch back and keeps the work in `omp/restored-<lane>`. Unsaved changes to other files on the main branch are left untouched; if they touch the same files or the main agent is working, the integration is queued and restarts on its own; a conflict goes back to the lane's agent and, once resolved, a confirmation click is required, even after a restart. Integration stops instead of overwriting ignored files in the project (for example `secret.json`) and, if interrupted halfway, also restores the files. Requires Git 2.38 or later.
- Closing and deleting lanes: the X closes without losing anything (worktree and branch stay and reopen from "+" or the popover), "Delete worktree…" removes them after a confirmation that says how many never-integrated commits and files will be lost. A lane left half cleaned up is cleaned on the next attempt, a lane left "integrating" after Studio was closed becomes reviewable again on restart, and on Windows the folder is deleted only after the lane's processes have really exited.
- Lanes get a short name at the first message (the area being changed, without repeating names already used); double-click or right-click › Rename to choose it yourself. Worktrees resume their last chat when opened, which can be turned off with "Resume last chat".
- GitHub integration through GitHub CLI (`gh`) or a Personal Access Token. In the project picker (`+`) folders show their linked repository and a section lists remote repositories to clone and open with one click; tabs and the Git panel show outgoing and incoming commits, Pull, Push and Sync, and the GitHub Actions result (refreshed at most once a minute while the Git panel is visible). Pull and Sync set local changes aside and reapply them with git's autostash: on a conflict the operation is cancelled and they are left untouched, and Sync does not push when the pull failed. New GitHub section in Settings and in the initial setup; on macOS `gh` installed with Homebrew is found even when Studio is started from Finder.
- New empty project from the "+" in the top bar: Studio creates the folder with `git init` and, when GitHub is connected, also the public or private repository already linked as `origin`.
- Automatic check of the Git projects' remotes on opening and every 5 minutes: the tab shows incoming commits and the popover offers a preview and a quick pull only with a clean tree and a fast-forward. It can be turned off with Auto-fetch in Settings.
- Studio Doctor (Settings, `Ctrl+Alt+D` or `/doctor`): checks in under a second `omp`, Git and Git Bash, the terminal, local databases and reachability of the AI providers (custom ones too, on their own address), warns when Git is too old to integrate lanes, and copies an anonymised report to paste into a bug report.
- Redesigned graphical chat: text revealed sentence by sentence (blur, stream or final), a tray above the composer with todos, subagents and a queue of messages you can edit before they are sent, a badge-based composer for `@file` and `/` commands, and video and document attachments. Agent questions have their own card, which builds up while the model writes it, with a tab per question, "Recommended" in green, a free note and "Decide for me"; minimised, it keeps the answers already given, and after sending a compact summary stays in the chat.
- Drag files and folders from your system into the chat: they become `@` mentions showing the name, the full path appears on hover and the agent receives the path, with no copies and no size limit. Images up to 5 MB are also attached as a preview. The attach button opens a file and folder picker.
- `@file` mentions in the composer, the task editor and the Companion, with fuzzy search that favours open and modified files; in bubbles and task previews each mention is a tag that opens the file with one click. `/` after a space opens the command palette in the middle of a message too.
- Prewalk: plan with the active model and hand over to `@smol` once; it is armed from the composer without restarting the chat and can be enabled on single tasks too.
- Short titles generated by the light model for chat sessions (also shown in the terminal's `/resume`) and for queued tasks, which become the lane's name when the task starts in a new lane. They can be turned off in Settings → Tasks.
- Two-step Stop in the chat and in the terminal: the first click interrupts; if the agent does not stop, the button becomes "Force stop" and the second click ends the process with all its children. The same applies to `Ctrl+C` and `Alt+C` in the chat.
- Agent questions survive a window reload and can be answered from either the main window or the Companion; the first answer wins. Questions from an `omp` process that has already ended no longer reappear.
- When the chat gets no answer to a command, Studio saves a diagnostic report in the logs folder and shows its path in the error.
- Context menu on queued tasks (right-click or `Shift+F10`): Start, New lane, Edit, Copy prompt, Move up/down and Delete.
- Project tab name, initials, colour and preferences stay saved and come back when the project is reopened; in the project picker folders can also be found by their custom initials or name.
- `+X -Y` badges with the lines added and removed against HEAD on project tabs, the panel and completed tasks.
- Prototype Lab (experimental, enable it in Settings → General): each React 19 + Tailwind v4 prototype is a lane of the project with a live preview, an internal Git that saves every request as a recoverable revision, and an agent that reads the original project but writes only in the prototype. Prototypes reopen from the project popover and can be deleted for good from the tab's menu; `Ctrl+Alt+P` creates a free prototype that can later be attached to a project.
- Sign in to OAuth providers from Settings: "Sign in again", "Add account" and "Sign in with OAuth" open an integrated terminal running `omp login <provider>`, and the account list refreshes when it closes.
- The empty chat shows the `omp` banner with the installed version, animated the first time; the same wireframe banner replaces the grey placeholders while `omp` starts or a session loads.
- After an `omp` update the empty chat shows, under the banner, how many changes arrived, as the terminal does: clicking the notice or `/changelog` (`/changelog full` for the full list) opens them in a window. Once read, the notice disappears from the terminal too.

### Changed
- New logo: omp's square pi. On Windows the icon is the pi alone and the window switches to white legs when the taskbar is dark; on macOS and Linux the pi sits on a dark rounded tile. The logo in the top bar and in the Companion follows the theme.
- The thinking level is always chosen with a slider that shows only the levels the selected model accepts, in the composer, the Task Editor and Roles; the quick cycle skips unaccepted levels too.
- The composer's context window shows the same breakdown as `/context` (system prompt, tools, skills, messages, compaction reserve and free space).
- Studio command results and startup notices (role, model or thinking changes, copy, fork, rename, command and attachment errors, MCP tools that failed to mount) appear in a label above the composer instead of in the chat, which stays on the welcome screen. Confirmations disappear after 4 seconds, warnings after 8, errors when you close them or send a new message.
- On macOS "Restart and Install" replaces the installed app by itself and reopens it, without opening the DMG; if it cannot, it opens the DMG as before.
- Two-line session history (title and time, then the first message) grouped into Today, Yesterday, Last 7 days, Last 30 days and Older; the list reads only the project's folders and a long session reopens without the cascading animation.
- Quieter project tabs: the active tab has a light tint of the project colour, the dot breathes while a project works in the background, a steady amber ring marks finished work and a breathing one an awaited answer; Lab prototypes have their own icon.
- The model is chosen with the same picker in the composer, tasks, roles and the `Ctrl+P` cycle, and search also finds names written with spaces instead of dashes.
- Dialogs, confirmations, the shortcut guide and settings use shared windows and controls, keyboard accessible and sized to their content; in settings `Ctrl+Enter` saves and `Esc` cancels the edit without closing the window.
- The Companion speaks like Studio: it is opaque, the task field is the chat composer with project, directive, role and file badges, questions use the same options as the chat and the window opens and closes with a short fade. The destination project is chosen with `#project`, while `@` stays for files.
- Quotas with a single ring indicator that follows the theme, in a non-modal popover that lists the provider of the model in use first; the quota-exhausted block appears in the tray above the composer with "Switch to … and resume".
- The bottom bar shows only the Studio and `omp` versions and the state of the open lane's agent.
- Files and Git column like VS Code: icons coloured by language, names tinted by Git status, files excluded by `.gitignore` dimmed and indent guides; the branch menu is a popover and Pull, Push and Sync are highlighted only when there is something to do.
- Agent panel with the Queue, Sessions and Rules tabs as a selector with counts; queued task prompts are formatted, a click on the text opens or closes it and never starts the task, and "Start", "New lane" and "Edit" stay visible in compact view too.
- The Task Editor writes like the chat: the same `@file` and `/command` tags, screenshot thumbnails, "Save" (`Ctrl+Enter`) as the main action with "Start now" and "Start in new lane" next to it; role, model, thinking and editor context are visible under the prompt and directives are chips.
- Central column, Studio Browser and Lab with a single 32 px bar, editor tabs with an amber dot for unsaved changes, banners on a neutral surface and the Mermaid whiteboard following the theme.
- The terminal is stopped from the column header with the same button as the chat; the quota banner above the terminal is gone because the TUI already shows the error, and the terminal uses the full column height.
- Column tabs read as a phrase: "Files · Git · Agent" on the left, "Terminal · GUI" on the right.
- Cleaner chat: no line between conversation and composer, a round send button, headings never smaller than the text, the tool call list open by default and pinned to the latest call, and the `@` and `/` palette above the cursor line.
- Todos, subagents and jobs use the tray's neutral status marks; a subagent's panel shows its work formatted and keeps the keyboard while open.
- Stable "Recent activity" order in the project bar: a project moves to the front only when an agent starts working, `Ctrl+Tab` walks through all projects without bouncing between the first two, and the order survives a restart.
- The project picker (`+`) shows only folders not yet open and the available remote repositories.
- Faster startup: only the active project's agent starts right away, the others one at a time in the background (immediately for those with queued tasks); files open without waiting for git, files over 5 MB or binary show a notice, and no background git checks run while Studio is minimised.
- Studio records startup, file opening, session loading and git command timings in `perf-trace.log`, in the logs folder, to find where time is lost.
- On macOS the composer shortcuts (`Alt+R`, `Alt+N`, `Alt+1`…) are used with `Control+Option`, so Option types characters such as € ç ñ again; outside the composer `Control+Option` stays with the global shortcuts.
- "Disconnect" in the GitHub section disconnects Studio only; when access goes through the GitHub CLI a dialog asks whether to sign out of `gh` too. The saved token is readable only by its owner (macOS and Linux).
- On Linux the GitHub section points to cli.github.com to install the CLI.
- macOS is supported on Apple Silicon (M chips).

### Removed
- The spinner on working project tabs: the dot already shows the state.
- The "Lab" button in the top bar: prototypes open per project from the popover or the lane row.
- The old Lab features: comparing 3-5 variants, preview annotations, the dedicated Chromium renderer, export as a Vite project and hand-off packages to the main session. Prototypes created with 1.6.0 are not imported: they stay on disk in `<project>/proto/<id>/` and drafts (on Windows) in `%LOCALAPPDATA%\omp-studio\lab\drafts`.

### Fixed
- The chat no longer falls minutes behind while the agent writes long files, and "No answer … within 60s" errors no longer appear on an apparently idle session: Studio receives only the new parts of messages from `omp`.
- An error while handling an event no longer blocks all later chat updates, leaving it on "Running".
- The bar under the composer no longer stays on "starting..." while the agent works, and the picker shows the model in use.
- When resuming a session, assistant text and tool calls come back in their real order.
- The chat follows new content again when you scroll back to the bottom after reading earlier messages.
- In the composer the chosen role stays the one shown even when several roles use the same model, and `Ctrl+P` really walks through every role in the cycle.
- In agent questions, Enter on the "No" button answers "No" instead of "Yes", and a double Enter no longer sends the answer twice.
- With IME input (Japanese, Chinese, dead keys) Enter confirms the character without sending the message.
- Pasting text from Word, Excel or Outlook inserts the text instead of an attached image.
- The agent's task tool no longer deletes the screenshots, title, model and editor context of queued tasks when it adds or edits a task.
- A task's role no longer truncates models with a colon in their name (for example `ollama/qwen3:32b`).
- Tooltips close on click on pills, badges and buttons, appear after 300 ms and no longer repeat the labels of close buttons.
- The quota popover opens even with several accounts linked to the same provider: each account has its own section.
- Updating `omp` from the bottom bar also works on macOS with Studio opened from Finder or the Dock, and the displayed version updates when `omp` is replaced.
- Sessions stored in folders with unrecognised names no longer disappear from the project history.
- The preview of prototypes created by the agent (`studio_preview`) no longer stays black: it runs in a sandbox with its own security rules and pinned library versions, and an error shows the real message. Prototypes with icons created before need to be regenerated.
- On startup Studio no longer reopens a prototype preview from a previous session, and switching previews quickly no longer shows the previous file.
- Closing a terminal while it starts no longer leaves an `omp` process in the background; on macOS and Linux closing a chat or quitting Studio also stops the processes started by the agent, and temporary session configuration files no longer stay in the temp folder.
- When Studio closes, the latest project and lane changes are saved.
- The Companion shortcut closes the window even when the interface does not respond; Escape closes the suggestion palette without closing the window and the pin is always visible.
- With the Lab disabled, `Ctrl+Alt+P` opens the setting that enables it instead of doing nothing.
- The English interface no longer shows Italian text in settings, chat, tools, code blocks, the built-in browser, the Git panel, the file tree, the editor, the terminal, the top bar "Queue" button, Doctor checks and task directives.
- With a narrow chat column, for example next to a prototype preview, the composer keeps its side margin and role, model, thinking and prewalk scroll horizontally instead of overflowing the edge; the send button always stays visible.
- The macOS app downloaded from the DMG opens instead of being reported as "damaged": the whole bundle is signed (ad-hoc signature). Until it is notarised, the first launch requires System Settings › Privacy & Security › "Open Anyway".
- On Linux updating replaces the running AppImage and restarts Studio; with the `.deb` package Studio stays open and explains how to finish the installation.
- The Studio update shows the SHA-256 fingerprint as verified only after the download.
- Updating on the Nightly channel no longer fails with a 404 error right after a release and no longer falls back to an older build's installer.
## [1.6.0] - 2026-09-21

### Added
- Live stopwatch on every running tool: next to the tool name the elapsed time ticks in tenths of a second (`0.1s`, `12.8s`, and past the minute `1m 14s`), then freezes on the call's real duration in a dimmer tint. During a long command — build, tests, dependency install — you can tell at a glance that work is progressing, even with the tool group collapsed, where the stopwatch now sits beside the status text. Digits are fixed-width and the time column is reserved: nothing shifts while the numbers change. A single clock serves every call in the session and switches off when no tool is running.
- Icon quality and registry audit tool: new `npm run check:icons` audit script (`scripts/check-icons.mjs`) to inventory all icons in the `$lib/icons` registry, ensure proper Lucide resolution, enforce the architectural ban on direct imports, and detect unmigrated raw inline SVGs; interactive inspection modal in "Settings → Appearance" featuring multi-scale previews (14px, 16px, 20px, 24px), contrast verification, quick import copying, and migration tracking.
- Fluid task dispatch from the queue: clicking Run immediately collapses the task row from the queue and smoothly reveals the prompt as the first chat message (progressive blur, fade, and real-height expansion via `chatReveal`), masking the technical latency of `omp` process spawning, RPC handshake, and session initialization; if startup takes longer than 400ms a subtle "Launching new session..." activity indicator appears with shimmer effect, and if startup fails or the process exits the prompt retracts symmetrically while the task snaps back to the top of the queue with a visual flash.
- Keyboard shortcut Ctrl+Tab (and Ctrl+Shift+Tab) to quickly switch to the next or previous open project, with cyclic navigation following the project bar order and seamless support from both chat and integrated terminal.
- Unified task progress display for TODO phases and subagents: work stages and background processes are presented in compact rows with clear and consistent status indicators (green checkmark for completed, red cross for failed, amber warning for blocked, neutral grey for abandoned or aborted), a smooth loading ring for active tasks, and technical details expandable on demand with a click, avoiding intrusive auto-expansion and fully honoring reduced-motion settings.
- When you name a piece of interface text — "label Dati dell'immobile da ridurre di dimensione", "shrink the Totale contributo text", a badge quoted with quotes or backticks — Studio searches the project for that text itself before sending the message and attaches the exact file and line to the agent, with two lines of context. The agent starts from the right place: one targeted read, one edit, one verification, with no random file browsing. The search is local and time-boxed (it stops within a quarter of a second), uses `git grep` where available, skips folders such as `bin`, `obj`, `node_modules`, and `.git`, ignores binary files, and never leaves the project folder; when it finds nothing or fails, the message is sent exactly as before. Alongside the text, a compact list of the project's changed files is attached too (names and status only, no diffs and no file contents), omitted when nothing has changed.
- Bilingual Italian/English interface with a selector in "Settings → General": the language follows the operating system by default and can be pinned to Italian or English. Switching is immediate and never reloads the window, so agent sessions, terminals, and live previews stay alive while the text rewrites itself. Dates, times, numbers, and amounts follow the user's region, and the user documentation (README, shortcuts, changelog) is available in both languages.
- Automatic detection of input waiting and post-turn quick replies via Companion and OS notifications: extended turn analysis using the lightweight `smol` model to detect when the agent finishes by asking questions, seeking plan confirmations, or requesting decisions without formally invoking the `ask` tool; the project immediately transitions to the attention state "Needs response", highlighted in the project bar and surfacing an interactive card at the top of the Companion with the extracted question and clickable options, routed directly as a new prompt to the chat; when the app is in the background, an OS desktop notification triggers immediately with the question text so users can reply within 5 minutes, preserving the Anthropic cache hit.
- Safety confirmation modal when closing a project, protecting running and queued tasks: closing a single project warns about queued tasks or an active run and lets you keep or discard the queue; closing during active processing aborts the run and moves the task prompt and settings to the top of `.omp/tasks.json`, intact on reopening. Quitting the application asks nothing instead: queues stay with their projects, any interrupted task returns to the top of its queue, and the window closes right away.
- React 19 + Tailwind v4 frontend prototype lab: dedicated GUI space in Studio's central column to design, compare 3-5 component variants, and iterate multi-screen flows with mock data in an isolated and secure sandbox, running concurrently with the main agent in the same project.
- Interactive preview with element selection and revision-bound annotations: responsive toolbar with Desktop (1280x800), Tablet (768x1024), and Mobile (375x667) presets, zoom, refresh, and on-screen visual inspection mode featuring automatic redaction of passwords and Bearer tokens, alongside preventive blocking of annotations sent on inactive revisions.
- Offline compilation and execution without external CDNs: local `esbuild-wasm` compiler with closed VFS resolver, isolated worker thread, and pinned dependency catalog (React 19.2.8, Tailwind v4.3.3, Lucide, Radix Dialog, Recharts, Motion) with trusted local precompiled bundles for instant startup without an internet connection.
- Managed Chromium renderer with active network policy and crash-recovery watchdog: dedicated Chrome for Testing process with an ephemeral profile free of personal data, virtual origin `http://lab.virtual` without native Tauri bridge, CDP interception in the controller blocking `location.href` navigations and unauthorized external requests via `BlockedByClient`, and watchdog with instant termination of infinite loops in under 2 ms and target recycling.
- Confined write broker on real paths and deny-by-default tool allowlist as a standalone OMP extension: blocks shells (`bash`), runtimes (`eval`), generic file writes, host browser, debugger, and MCP; enforces canonical path validation preventing `..` traversal, absolute paths, cross-prototype boundaries, and symlink/junction traversal; preserves delegation to author subagents who inherit the same constraints.
- Local revisions per change request with atomic file state, outcome, and explicit status (`rendering-ready`, `verified`, `interrupted`): non-destructive rollback to a previous revision without rewriting history and prototype duplication with recorded provenance (history and contents remain outside Git within Studio's local store).
- Stable project context acquisition with targeted selection: reads the effective working tree including uncommitted user changes, SHA-256 cryptographic digests, and provenance; strictly excludes credentials and secret files; multi-pass consistency verification against concurrent writes by the main agent; frozen read for context tools and drift detection with refresh only upon explicit user request without regenerating the prototype.
- Standalone export and adaptive handoff to main agent: exports any revision as a standard independent React project with Vite + Tailwind v4 build, and provides a structured delivery package for adaptation by the main agent to the project's actual stack (including Svelte 5) without forced auto-merges.
- Backward compatibility and reversible `.gitignore` migration: legacy HTML prototypes generated by `studio_preview` (`proto/*.html`) remain readable and viewable, while the automated `.gitignore` rule is updated to `proto/*.html` to enable Git tracking of new prototypes under `proto/<id>/` without altering user-defined rules.
- Companion composer with `!` suggestions for all configured roles and most frequently used models across projects, selectable via keyboard, alongside image attachments via file picker, paste, or drag-and-drop with preview and removal prior to saving.
- Out-of-quota stop detection and assisted recovery across GUI, TUI, and Companion: detects in real time when an agent halts due to exhausted quota, credits, or provider spending limits without configured fallbacks, establishing a persistent attention state; offers a one-click switch to the next healthy role and relaunches the failed turn via `/retry` while preserving context and avoiding non-idempotent re-execution of already applied tools; extended to the Companion with a priority card and automatic one-click terminal-to-GUI switching; introduces a non-blocking "no reserves" preventive warning in the composer for models lacking fallback chains.

### Changed
- Project cards in the Companion now always show every open project, without the "+N more projects" button that hid them. The project name sits on its own dedicated row and is always visible: quota chip, state badge, and queue counter live on a second row below the name, so information no longer overlaps and no chip can squeeze the name out of sight.
- Thinking effort icon upgraded to high-quality Lucide standard: replaced the crude inline SVG in the reasoning slider (`ReasoningSlider.svelte`) with the official high-fidelity vector `IconBrain` (from `@lucide/svelte/icons/brain`), tokenized via `--icon-size` for consistent stroke weight and optimal contrast.
- The Companion window has a new structure: the new-task field stays at the top, always large and always focused, and below it every open project has its own card. The card of the project asking you something expands to the full window width and the others move below it; a working project shows what it is doing on one line, an idle one shows the next queued tasks (three, then the remainder), and one that just finished shows the first lines of what it said along with how long ago. Clicking the project name brings the main window forward on that project: "it finished, show me what it did" no longer goes through the task queue. The `+` next to the state prefills the field with that project's mention. In Spotlight mode the window fits its height to the content; in Widget mode it keeps the size you chose. Removed the aggregated queue board and the request pagination: every question now has its own card.
- "Finished" and "idle, give me work" are no longer the same state: completed work stays flagged as completed until you bring the focus back to that project, even when it was the project open in the main window.
- Frontend prototype lab isolated and parked behind an alpha flag (disabled by default): access to the Lab surface is now controlled by the «Prototype lab (alpha)» setting in Settings → General; with the flag disabled, commands and the Ctrl+Alt+P shortcut redirect to settings, and Lab code is loaded via dynamic import only when opened, removing impact on startup time and initial bundle size.
- The chat timeline now collapses operational tools only: agent comments and explanations remain readable in the conversation, while `ask` questions and their answers stay as standalone items that separate work groups.
- The agent's waiting state has a new indicator: a nine-dot grid whose lights sweep from left to right, a "Thinking" label crossed by a moving highlight, and — after the first second and a half — the elapsed time in fixed-width figures (`0.3s`, `12.4s`, `2m 5s`). The stopwatch measures the whole turn, so it does not restart every time the agent switches between thinking, writing, and running tools. The same grid replaces the status dot in tool group headers, where it stays permanently visible and changes color instead of appearing and disappearing: grey once the work is done, red on failure. When a tool is running and the model declared no intent, the header now names the tool in use instead of showing a bare number. With animations turned off, or with the system's reduced-motion setting, the grid stays still and legible while the stopwatch keeps running.
- Agent sessions started from Studio read files in larger chunks (1200 lines instead of the default) and receive a permanent economy directive: batch already-identified independent searches into a single response, search for the literal text before opening files, read only the useful files and ranges, handle single-file work directly, delegate only when there are at least two genuinely independent workstreams (dispatched together, with no idle waiting), and run a single targeted verification at the end. The result is fewer wasted round trips before the first edit. This applies only to processes started by Studio: your personal configuration in `~/.omp` is left untouched, and sessions already open pick up the new values when reopened.
- Faster, steadier Studio and terminal-tab startup: removed a blocking PowerShell process from Windows notification setup, replaced the terminal's PowerShell wrapper with `cmd.exe`, parallelized the initial project read, and reused the resolved theme and preferences before the first frame, preventing both the false "no project" screen and the visible quota switch from the old ring to the configured bar.
- Companion redesigned with dedicated subcomponents: more readable agent questions, composer tokens aligned to the neutral design system; Spotlight blur-to-close is off by default (Esc only, configurable).
- Smooth animation for opening and closing the sidebar: sidebar appearance and dismissal triggered by the Pi icon in the top left (and the `Ctrl+Alt+B` shortcut) is now animated with a smooth grid layout transition, fade, and content slide without stutter or reflow recalculations, featuring tactile feedback when pressing the icon and automatic respect for reduced motion preferences.
- Inline token rendering and removal of duplicate text in Companion: recognized tokens (`@project`, `/directive`, `!role`, or `!model`) are rendered directly as colored semantic pills (blue for projects, green for directives, purple for roles and models) inside the writing area, maintaining perfect cursor alignment and smooth text editing; eliminates duplicate prompt and tag displays beneath the field, reserving the bottom area solely for genuine warnings or ambiguities.
- Always-visible task configuration options integrated into layout: removed the collapsible accordion and card container in TaskEditor in favor of a natural flow directly beneath the prompt text area, featuring dedicated sections for profile/role, specific model, thinking effort level, and a directive grid with active counts.
- Companion task input transformed into a chat composer: a single rounded surface that expands with text (one line when empty, up to eight), Enter to save and Shift+Enter for a new line, clickable `@project`, `/directive`, and `!role` pills in place of help text, and a round submit button that spins while saving. The interpretation preview is now a strip beneath the field rather than a card containing a box, and an unrecognized project is flagged as a warning rather than an error.
- More forgiving model search: hyphens, dots, slashes, and spaces are ignored and terms can be entered in any order, so "gpt 5.6", "gpt 56", or "gpt sol" all find `codex-openai/gpt-5.6-sol`. Applies to the composer model menu, model picker, Settings Catalog tab, and Companion `!` suggestions.
- Agent system messages are no longer walls of text with raw XML. Background subagent results become a compact row displaying status, role, duration, response size, and summary, with a click opening the full transcript in the drawer; messages exchanged between agents display sender, formatted body, and what they reply to, omitting service text intended for the model; reminders and internal instructions that `omp` writes for the agent rather than the user remain hidden, and the new "Show agent internal messages" toggle under Settings → General displays them as compact rows when needed to understand what guides the agent. Three or more consecutive system notices collapse into a single expandable row. Unresolved todo reminders are no longer printed in chat; the todo strip instead shows a reminder counter (`1/3`), turning amber on the final attempt when the agent stalls. The same treatment applies inside the subagent transcript drawer.

### Fixed
- Quick reply with prefilled text in the Companion window properly submits the answer without requiring manual edits, preventing the agent from remaining suspended awaiting input.
- Conversation context in Companion questions is no longer raw text: bold, lists, headings, quotes, and code blocks are rendered as in the chat, and the box opens on the **end** of the message instead of its beginning. What you need in order to answer is the conclusion, not the preamble; scrolling back up the message still works.
- Tool grouping and model footer deduplication in the chat timeline: consecutive operational tool calls (along with their internal thinking/reasoning turns that contain no text or images for the user) are now properly consolidated into a single compact tool group rather than producing isolated cards with repeated model footers at every turn; agent narrative comments and explanations remain readable in the main timeline and the model/cost footer appears only on the final response.
- Externally deleted tasks no longer resurrect upon project reload: disk file synchronization (watcher, Companion window, or /tasks command) now replaces in-memory lists while preserving only in-flight dispatching tasks, preventing deleted tasks from reappearing on subsequent saves.
- Generic agent errors no longer freeze the task queue with false quota alerts: quota blocking is now triggered exclusively upon genuine credit or quota exhaustion from the provider, and resets automatically when sending a new prompt or starting a turn.
- Brief notification mode no longer reveals the agent's question text in the notification center or lock screen, protecting user privacy.
- The Ctrl+Tab project-switching shortcut respects text fields, Monaco editor, and open modal dialogs, preventing accidental project changes while typing or confirming actions.
- Settings navigation, shortcut descriptions, and status popovers update immediately when switching languages without requiring an application restart.
- All actions and status labels in the Companion window are now fully localized in Italian and English.
- Background omp processes started via RPC are cleanly terminated when Studio exits, preventing orphaned processes.
- Failures during initial project loading now display a visible error banner and enable protected read-only mode instead of showing a misleading empty state.
- The Companion no longer shows finished work as still queued. A task that left the queue to start was remembered as "active" forever, and the next interruption — closing the project while the agent was working, quitting Studio — pushed it back to the top of the queue together with the last launched task, even when that work had been done hours earlier. The memory now lasts only for the window in which the prompt can actually be lost, that is until the omp process shows its first sign of life: if the process dies before receiving it the task returns to the queue as before, but once the prompt is in a session it stays in that session, resumable from history, and never reappears among the things to do.
- Studio no longer fills `~/.omp/logs` with log files. Every query to `omp` (quotas, model catalog, version, update check) spawns a process, and `omp` opens one log file per process that it can no longer clean up once the system recycles the PID: on the test profile that was 9,684 files for 32 MB, almost 3,000 a day, 1,762 of them from the quota panel alone. The log of the process just queried is now deleted right after its output is read, and at startup Studio sweeps the files `omp` itself considers expired for more than five days. Logs of real agent sessions are left untouched.
- The quota panel queries `omp` once for all windows and no longer queries it at all while the window is minimized. Previously every open window ran its own 90-second timer, overnight included: six windows meant six processes and six provider API calls every time, with near-simultaneous reads (716 intervals under 5 seconds in a single day on the test profile). The value now lives for one minute in a shared cache, read once even when six windows ask together; the "Refresh" button stays immediate, with a ten-second floor, and coming back to the foreground re-reads the quota at once when it is stale.
- A task that fails to start is no longer lost. Launching from the queue treated the prompt as delivered as soon as the send call returned: if omp rejected it, or the session had not been published yet, the task left the queue anyway and all that remained was an empty session, without the text you wrote. The task now leaves the queue only on confirmed delivery, otherwise it goes back to waiting with the reason on screen. And when the prompt is waiting for startup to complete and the omp process dies before receiving it, the task returns to the top of the queue with its prompt, attachments, and settings, instead of leaving only a chat notice. A task being dispatched also counts as queued work when closing a project, which previously took it away without asking because it only looked at tasks still at rest.
- Launch history is no longer wiped by the other window and no longer grows without bound. The list arriving from the Companion is merged with the local one instead of replacing it: an older copy used to delete the launch just recorded here, which is the only copy of the prompt of a task that left the queue. The fifty most recent launches per project are kept, with prompt and images only for the last three, because the global task store is rewritten in full on every queue change: on the test profile it went from 3.5 MB to 171 KB.
- Re-reading a project queue after an external change (terminal, `/tasks` command, another Studio window) no longer discards tasks created in the meantime: the file remains the source, but a task not yet saved stays in the queue instead of vanishing.
- In the Agent panel's Queue tab the "New task" button now spans the full width with centered text, and the state badge ("OMP is working", "No OMP session") sits on the row below, also full width: previously the two shared one very narrow column and the button label broke across two lines. Over-long state labels are now truncated with an ellipsis instead of bursting out of the chip.
- The Companion queue is now driven row by row: every waiting task has its own button to run it immediately and its own trash can to remove it, long queues show the first three tasks and the counted remainder without scrolling to avoid obscuring active projects.
- The reason a job cannot start is readable on screen, in amber below the queue, instead of hiding in a tooltip on a disabled button that neither the pointer nor the keyboard can interrogate. And the button is no longer active while the agent state is still unknown: in that case the click used to do nothing, silently.
- The Companion speaks one language: project states, save confirmation, window button labels, and attachment labels now go through translation like the rest of the application. Previously, with the interface in English, the same list mixed "Awaiting response" with "Al lavoro".
- Fixed the square corners on the Launcher layout's writing field, which clashed with the rounded rest of the window, and restored the frame around the quota-recovery card, which had neither background nor border: three style values referenced names that do not exist and silently collapsed.
- More legible colored text in the Companion: the "working" state, the "Recommended" badge, the save confirmation, token prefixes, and history headers now use the tint meant for text, clearing the AA contrast threshold they previously missed (from 3.45:1 to above 5:1).
- Larger click targets where they were too small to hit reliably: window buttons, the `@ / !` pills, starting a task, "+N more projects", and removing an attached image all reach the required 24px without enlarging the graphics.
- The task queue now explains why a job cannot start — including the actual question blocking the chat — instead of ignoring the click; optional questions asked after completed work no longer stop the queue, and cards keep titles, excerpts, and badges inside their borders even with long text.
- The `/` command menu no longer covers the task text: in the task editor the command panel opened on top of the writing field, hiding it entirely, so you could not reread what you were typing. The panel now lives in the window's top layer, opens below the field, flips above it when there is no room below, and shrinks itself in short windows, scrolling internally instead of overflowing. The chat palette benefits too: surrounding panes no longer clip it.
- Fewer focus steals while the agent works: the live browser viewport no longer takes focus back when Studio is in the background, modals that appear on their own (update notice, model health check) no longer pull focus while you are working in another application, and jumping to a line in the editor no longer moves the caret into Monaco when the window is inactive. A diagnostic trace was also added, recording every focus change alongside the agent activity in progress, to pin down the remaining cases.
- Typing in the editor while an agent is active no longer redirects keystrokes to the chat composer: the "type-to-focus" shortcut now respects Monaco, the terminal, and other writing surfaces.
- Launching a second instance of the application (for example from tests, builds, or commands run by an agent) no longer steals focus from the user's active window: instead of forcing Studio to the foreground over other open applications, the event is signaled discreetly with an informational taskbar alert.
- The Companion immediately displays queued tasks for projects already open, including after startup or reopening: synchronization is repeated whenever the window appears, queues already read are no longer erased by a late global-store read, and changes made in the main window reach the other webview.
- The Companion layout changes immediately: picking a preset in "Settings → Companion" redraws the window at once, with no need to close and reopen Studio. The same applies to every setting and to the theme: what you change in the main window reaches the Companion while it is open.
- In all five layouts you can click a project to open and close its task queue, with the "Run next" button: previously only the Dashboard layout responded and clicks did nothing elsewhere. Project rows are now reachable from the keyboard (Tab, Enter, or Space) too, and the Inbox and Dashboard layouts also show the project list.
- With the window pinned the project list is complete: the "+N more projects — pin the window" hint no longer shows on an already pinned window, and in ephemeral mode that button now really pins it instead of unpinning. The pinned state is shared between both windows, so the top bar chip and the Companion header no longer contradict each other.
- The Dashboard layout shows the agent's intervention requests: they used to be invisible in the very preset meant for monitoring, and questions could not be answered from the Companion.
- In the Launcher layout the "N attention requests" pill collapses again on a second click; in the Inbox layout the collapsed composer opens with a click (or from the keyboard) while requests are pending.
- In Spotlight mode the drag handle no longer swallows clicks on the first element of the window (the Launcher composer, the first project row in Compact).
- Renaming a project or changing its color is reflected in the Companion right away, which previously kept the old name until restart.
- Task queues no longer vanish when closing and reopening Studio. At startup Studio never read the open projects' `.omp/tasks.json` (the project list arrives from disk a moment later, and nothing re-read the queues), so on exit it saved an empty queue over every project file, wiping its contents. A project's queue is now read before it can be written: if the read fails the save is cancelled instead of blanking the file, a task added while the file is still being read is no longer lost, and clearing a queue no longer brings it back. Adding a task from the Companion and the terminal `/tasks` command now fail with an error too, instead of overwriting a queue they could not read.
- Removed accidental agent interruption with the Esc key: pressing Esc inside a project now closes only modals, menus, or palettes and no longer interrupts running execution, which can only be stopped via the dedicated stop button.
- Custom answer and "Other" option in Companion: clicking "Other (type your own)" in the Companion quick reply card immediately opens the input field for entering a custom reply using the Enter shortcut, no longer sending the literal string to the process and preventing unformatted CLI terminal dumps (with `▮` characters and duplicate prompts) from appearing as question detail text; cleaned CLI artifacts from detail messages and added the "Recommended" label to suggested options.
- Background agents failing due to quota exhaustion or provider errors are no longer masked as "Completed": project state correctly preserves the attention condition, preventing the green checkmark icon from misleading the user.
- Closing projects and scratchpads from project popover works again: command is dispatched before the panel unmounts, preserving confirmation dialogs for projects with queued or running tasks.
- Project popover styling and badge: replaced legacy fixed-size square box with a proportional geometric chip matching the queue drawer; custom abbreviations (such as "OMP-S") no longer wrap or overflow, and headers align with consistent spacing and heights across name and path.
- Queue popover styling and project badge: replaced legacy fixed-size circular dot with a proportional geometric chip neatly accommodating any project abbreviation (including custom tags like "OMP-S") without line breaks or overflow; reorganized group headers with clean column alignment between project name and run status, eliminating misaligned fixed indentation.
- Tool call grouping and model footer deduplication in GUI chat: narrative or explanatory commentary emitted before and between tool calls (typical of models such as Muse Spark or contributor models that do not use a dedicated thinking channel) is now bundled into the compact `ToolGroup` execution rather than breaking tools into isolated individual cards; inside the expanded group, text steps render with clean formatting and the model badge with cost is deduplicated, appearing only at the bottom of the assistant's final response.
- Companion once again displays the agent's question and allows answering: previously, a project requesting a reply displayed only the "Needs response" status without the question, because the request was discarded whenever the agent did not attach a detail message (which was almost always the case). The card now displays the question, its sequence position (`1/2`), descriptions for each option, recent chat messages with a button to view more, and a text field for freeform replies. System notifications and the project popover also display the question text instead of remaining blank.
- Fast task input in Companion interprets project, directives, and role locally while typing and invokes the `smol` model only upon saving when needed, avoiding continuous background processes and the Windows error 206 caused by excessively long command arguments.
- Companion monitor now displays the actual status of each project and, exclusively for agents actively working or awaiting replies, shows the model and account quota currently in use.
- Toolcall deltas during streaming are no longer mistaken for thinking blocks, eliminating spurious "Thinking · 1 line" boxes between responses and tools.
- Companion colors restored: pills, warnings, confirmations, and accent borders previously used color names absent from the theme and were discarded by the browser, rendering inherited color text over transparent backgrounds (missing projects appeared as bare red text and warnings as blue text without borders).
- Companion `@project` and `/directive` suggester is no longer clipped: opens below the input field in the top window layer, whereas previously it opened upwards and was cut off by the screen boundary or scroll container.
- Colored project dot in Companion now matches project bar tint in main window: theme tint was previously parsed as HSL degrees, causing each project to render in an unexpected hue.
- Focus is no longer stolen while typing a prompt: agent questions arriving from background projects no longer steal focus from the composer or TaskEditor, global type-to-focus no longer hijacks keystrokes from controls on other surfaces, live browser viewport reclaims focus only when lost following remounting, and Esc/Ctrl+Enter pressed outside TaskEditor no longer dismisses it.
- Agent reply requests no longer bring Studio to the foreground while you are typing in another application or in the Companion: the card receives focus only when the main window is already active.
- Fixed false modified state when opening documents in editor: Monaco now preserves the UTF-8 BOM (`﻿`) and aligns initial baseline on load, preventing unjustified dirty indicators and "Save" button visibility on freshly opened files from the filetree or GUI links.
- Companion window remembers its configured size: previously widened upon every reopen. Dimensions were saved only upon pinning (including invisible resize borders that accumulated with each cycle), while pinning via the top bar button in the main window completely cleared saved dimensions back to 560x520. Window position and size now persist when closing the window and quitting the app, persisting upon reopen in both Spotlight and pinned modes.
- The Companion no longer flashes while you answer a multi-question sequence in the main window. Attention state travels over `emit`, which also delivers to the sender: the main window re-applied its own announcement and, since the JSON round-trip drops the empty fields that `ask` questions carry, judged it different from the state it had just published. The result was a continuous bounce between the two windows: the card was redrawn dozens of times per second, the content jumped up and down and always fell back to the first question. Each window now discards its own announcements, and the comparison treats a missing field and an empty field as identical.
- Saving a task from the Companion is instant, first time included. The save used to wait for the full model load, which runs `omp models --json` (about two seconds) for a list the task does not need: it now reads only the configured roles and the local catalog, while the full list of available models loads in the background when the window opens, where the `!role` and `!model` mentions need it.
## [1.5.0] - 2026-09-08

### Added

- Customizable layout supporting vertical (portrait) displays and sidebar collapsing: automatic or manual switching between a 3-column horizontal view and a vertical view with editor on top and terminal/chat on the bottom separated by a horizontal splitter; `Ctrl+Alt+L` shortcut and status chip in the top bar to cycle modes; and the ability to hide or show the sidebar (File/Git/Agent) via `Ctrl+Alt+B` or by clicking the &pi; logo in the top left to dedicate full width to the editor and conversation.
- Two styles for the quota popover, selectable under "Settings → Appearance" alongside chip styling: "Telemetry", featuring a thin bar, hatched consumed area, and `OK / WARN / CRIT` status readouts for each window; and "Ring", with a circular meter per window that drains and displays a status pill as quota drops. Both cards render a live preview that updates with your choice, applying to both the main window and the Companion.
- Separately toggleable traffic light colors for the quota popover: chips and popovers now feature independent toggles, allowing the top bar to follow theme colors while displaying green/amber/red in limit details (or vice versa).
- Model check under "Settings → Models" now verifies each role's fallbacks in addition to primary models, and goes beyond seeking newer versions: flags models that can no longer be used—withdrawn from provider catalogs, no longer offered under active credentials, belonging to disabled providers, or lacking credentials—preventing quota exhaustion from leading to unexplained failures on missing fallbacks. The diagnostic report suggests replacement with available equivalent models or removal of obsolete fallbacks, never altering configuration without confirmation.
- Background model check: runs on Studio startup and repeats every 12 hours, refreshing provider catalogs only when older than one day. Warnings do not interrupt workflow: the "Settings" chip displays an orange exclamation mark when a configured model is unusable and a blue dot when only version updates are available; clicking opens the Models section directly, highlighting each affected role and fallback with the reason.
- Companion window featuring dual Spotlight and persistent Widget modes (`Alt+Space`), Quick Reply with chat context for agent inquiries, and natural language quick task entry: answer background agent questions and capture tasks for any project without interrupting reading or navigation in other applications; includes AI text parsing (automatic extraction of project, role, model, and directives), preventive quota exhaustion checks with explicit alerts, multi-monitor memory for pinned window position and size, dedicated Companion button in Studio's top bar, and quick interactive popovers on flagged project cards without switching workspaces or active views.
- Comprehensive hardening, automatic recovery, and accessibility for Browser Studio: automatic live stream reconnection with bounded backoff and instant retry button on disconnections; clean, deterministic teardown of all browser channels on chat termination or failure to eliminate orphan processes or files; keyboard isolation to the active surface supporting navigation (back, forward, reload with standard shortcuts); complete focus trap handling Escape on in-page dialogs and the Chrome Relay tab picker; and strict memory and queue message limits ensuring smooth, stable multi-project sessions.
- Explicit connection of a single personal Chrome tab to Browser Studio via the existing OMP Relay: picker displays only title, origin, and state necessary for selection; single-use grant binds project, chat, and target; screencast, input, and inspector reuse the same `BrowserViewer`, control epochs, and private takeover; revocation instantly halts frames and controls without closing Chrome or dropping login and SSO sessions; missing Relay capabilities yield targeted diagnostics limited to the granted tab.
- Explicit handling of dialogs, popups, files, permissions, and video recording for Browser Studio: alerts, confirms, prompts, and beforeunload dialogs triggered by pages display in a dedicated modal within `BrowserViewer` without blocking the runtime supervisor (immediate, safe interruption of agent actions in the absence of automated policy and tracked responses); new windows and popups opened by the page are automatically adopted as tabs within the same chat; downloads from remote origins are held in secure project quarantine and converted to conversation artifacts only upon explicit user consent; file uploads (`<input type="file">`) are restricted to opening the native OS file picker, preventing unmonitored or broad filesystem access by the agent (`UPLOAD_NOT_AUTHORIZED`); four distinct origin-level capabilities (clipboard read/write, geolocation, notifications) configurable directly from the toolbar; local tab video recording into standard MJPEG/AVI containers via a pure deterministic generator requiring no external `ffmpeg`, with coordinated save and purge paths.
- Targeted inspector for Browser Studio: integrated directly into the `BrowserViewer` surface without embedding the full Chrome DevTools; features Element Picker with non-invasive highlight overlay and semantic tooltip on native viewport CSS coordinates extracting tag, ARIA role, accessible name, text, unique CSS selector, bounding box, relevant computed styles, React/Svelte component, and cropped PNG screenshot; Console (500 items with consecutive message deduplication and stack traces), Network (200 items with in-place updates, advanced filtering, and on-demand response body download), and Actions timeline (100 items) panels managed via bounded ring buffers with automatic redaction of URL credentials, sensitive headers, and Bearer tokens; collapsible bottom dock with keyboard navigation shielded from leaking input to the browser and buttons to selectively insert structured context and cropped screenshots directly into the Composer prompt.
- Top-level origin policy, persistent per-project consent, and security redaction for Browser Studio: automatic navigation for local and loopback origins (localhost, 127.0.0.1, [::1]); explicit upfront consent for new remote origins via banner and status badge in BrowserViewer; persistent per-project storage with instant revocation from settings or toolbar; automatic suspension of agent actions upon top-level redirects to unauthorized origins; strict separation between document navigations and secondary resource loading (images, scripts, CDNs, APIs); automatic redaction of URL credentials, Authorization headers, cookies, and tokens across logs, events, and artifacts; and complete isolation of the Svelte frontend from raw CDP endpoints and internal secrets.
- Exclusive page control arbitration and private takeover for Browser Studio: rigorous management of alternating control between agent and user via monotonically increasing control epochs; atomic takeover on first human click or keystroke with buffered, single-dispatch interaction forwarding to Chromium; instant cancellation with structured CONTROL_INTERRUPTED error for any running agent operation alongside blocking of new commands; dedicated toolbar button to explicitly return control to the agent with a fresh page snapshot; and private takeover mode (activated manually or automatically on password/CAPTCHA fields) that continues streaming video to the user in the local viewer while completely blanking and sanitizing transcripts, screenshots, DOM, console, and network for the agent.
- New Browser surface in central column (`BrowserViewer`) for Browser Studio: opens automatically upon launching the `browser` tool or opening a managed tab, preserving Monaco editor state, open files, and static previews; includes toolbar with URL, navigation (back, forward, reload), tab selector, operating mode, responsive viewport selector (Desktop, Tablet 768px, Mobile 390px), controller status badge (Agent, User, Private), and instant screenshot capture to clipboard; renders live JPEG video stream as frames arrive using a latest-frame-wins policy and exact geometric coordinate mapping for cursor and scroll in native Chromium viewport CSS pixels invariant to window resizing, zoom, and DPI scaling.
- New contextual quota chip for the active project in the top bar with selectable styles ("Progressive ring" and "Filled pill"), option to always display percentage or only during alerts, toggle for provider name, and reorganized "Settings → Appearance" section with automatic theme gallery synchronization.
- Studio and the `omp` runtime now negotiate a versioned `browser-live-v1` capability upon session startup: serving as the foundation for the upcoming Browser Studio. Until the runtime exposes the live channel, nothing changes visually—the `browser` tool continues displaying summaries and screenshots as before—and Studio attempts no connection when the capability is absent from the runtime.
- The `omp` runtime now includes a browser session broker (`BrowserSessionBroker`) and a headless managed Chromium engine: isolates cookies and storage per project in dedicated directories, addresses tabs via identifiers tied to the specific chat session (preventing tab collisions across concurrent conversations), routes all CDP control through the broker, and cleanly terminates processes without leaving orphans.
- Binary loopback live channel and backpressure for Browser Studio: high-frequency video streams bypass the RPC channel via a compact fixed-length binary framing protocol (BLF1), featuring strictly bounded memory management and deterministic frame dropping for slow clients, instant reconnection without state loss, and direct screenshot capture at native viewport dimensions.
- Optional traffic light colors for quota under "Settings → Appearance": green when quota is plentiful, yellow below 30%, red below 10% or when exhausted, with dedicated palettes for light and dark themes. Disabled by default; when off, the chip continues following theme colors.
- Quota chip indicates via a small dot when a longer window (such as weekly) is nearly exhausted while the session window remains open, without altering the displayed percentage.
- More legible queued task rows with two selectable views under "Settings → Appearance": "Compact" (default) featuring full-width title and summary across three tiers with all badges beneath text and a two-line summary; and "Card" presenting each task as a separate card with a two-line title and three-line summary. Applies to both the Queue tab and global drawer.

### Changed

- Moved window layout configuration from "Settings → General" to "Settings → Appearance" with a new visual tabbed selector (Automatic, 3-Column Horizontal, Stacked Vertical) featuring integrated graphical previews, and removed layout chip from the top bar to streamline the application header (the `Ctrl+Alt+L` shortcut remains active for quick toggling).

### Fixed

- Studio no longer crashes abruptly due to web page content: dialogs, console messages, or download filenames containing specific non-Latin uppercase letters previously caused the application to crash during sensitive data masking, resulting in loss of unsaved work.
- Sensitive data masking in browser logs now covers all authorization tokens in a message (previously only the first was redacted while subsequent tokens appeared in plaintext in transcripts and artifacts) and also applies to the origin of permissions requested by pages.
- Browser Studio remote origin consent takes effect: "Allow for this project", "Deny", and "Revoke" are now propagated to the `omp` runtime, which enforces the agent's origin allowlist. Previously these were purely local Studio writes, meaning consent failed to unblock navigation, revocation failed to stop the agent, and badges reported states that were not actually enforced. When running against an `omp` runtime that does not yet recognize the request, decisions are no longer treated as applied; Studio explicitly warns and prompts to update the runtime.
- Keyboard no longer becomes unresponsive after page state changes: live surface is no longer unmounted on tab reconnections or reloads (stream status is now an overlay atop the last frame), focus returns to the surface upon reappearance, and key release events are reliably forwarded, preventing pages from getting stuck with pressed keys or modifiers.
- Tab updates (navigation, loading, taking control) no longer re-establish the live channel from scratch: previously each event consumed a single-use ticket, opened a new session counting toward the limit of 32, and reset the reconnect retry counter, leaving two open sessions instead of one upon opening the panel.
- Single-action rejections (already handled dialog, disallowed download, inactive recording) no longer tear down the entire stream forcing a full reconnection: only ticket, session, or stream errors close the channel.
- Private takeover no longer leaks page data: inspected element crop is neither produced nor attached to the prompt, inspection is disabled, and collected data is discarded as soon as private mode activates.
- Page dialogs no longer remain covering the panel after chat ends or tabs close, users can no longer double-reply to the same dialog (including holding down Escape), and commands sent while the channel is down now provide explicit feedback rather than failing silently.
- Merely hovering over the page no longer interrupts agent commands: control yields to the user only upon deliberate gestures (clicks, keystrokes, scroll wheel).
- Permissions menu no longer displays "Deny" as active for unconfigured permissions: without a page response, status displays as "Ask" per protocol specification.
- Companion window reliably reopens when clicking the top bar chip and via keyboard shortcut: resolved native webview creation failures on Windows caused by misaligned browser parameters between windows, guaranteeing visual and focus restoration on every invocation.
- Accurate active account detection for the quota chip: when conversations use specific provider credentials (e.g., a secondary account with different limits), the chip retrieves the exact pin from transcripts in both graphical chat and terminal without falling back to empty caches or losing associations when generation ends or recent sessions expire.
- Quota popover bars update consistently after initial opening: animation previously triggered only once on mount, so refreshing usage while the popover was open updated text percentages but left bars static. Bars and rings now track values with consistent animations both on appearance and subsequent updates.
- Remaining quotas are now announced to screen readers as level meters (with percentage and reset time) rather than progress bars, which previously suggested non-existent file downloads or operations.
- Attention ring on project cards and "Waiting" entry in the status bar now reliably trigger on agent questions: if inquiries arrived before the `ask` tool event—which occurs intermittently—status previously reverted to "Running", leaving cards without rings and resetting app icon badges despite having dispatched system notifications.
- Studio no longer hangs on startup with loading spinners across all panels: Companion window synchronization previously rewrote attention requests on every pass even when unchanged, and because that write occurred within the effect observing the list, it triggered recursive rerenders halting UI drawing. Writes now execute only when state genuinely changes.
- Fixed abnormal icon animation on "Verify Models" button under "Settings → Models": checking models now replaces the magnifying glass with a dedicated circular loading indicator, preventing improper rotation of static icons.
- Corrected keyboard focus ring clipping across the application: theme picker cards, window titlebar buttons, open tabs, session history rows, and context menus now utilize inset rings or dedicated margins to ensure focus indicators are never clipped by scroll containers, and restored visual keyboard focus indicators on toggle switches and model dropdowns.
- Accurate provider names in agent/model selector menu: models served through gateways with identifiers like `provider/model` are no longer conflated with native providers, correctly attributing providers in roles, fallbacks, and quick cycle drawers.
- File paths output by the assistant in fenced code blocks now render as compact clickable chips opening directly in the editor (supporting multi-line lists with dedicated copy buttons), resolving complex paths and line numbers via `resolve_project_file`.
- Intelligent version detection for model families (e.g., upgrading Gemini 3.7 Flash to Gemini 3.8 Flash): update checks now automatically refresh catalogs, respect active roles in the settings modal before saving, normalize numbering and preview formats, and ensure snapshot dates do not override semantic versions.
- Removed unwanted outline rings on file tree rows and root folder upon launching the application, aligning keyboard focus styles with background highlights.
- Quota chip percentage now matches current operational window: with Anthropic 5-hour windows intact at 100%, the bar previously showed two-thirds due to reporting the 7-day window. Bars and percentages now track the shortest limiting window; if any window is exhausted, the chip indicates exhaustion as requests will be rejected.
- Quota chip and popover bars now fill in consistent directions: previously the chip showed available quota while the popover showed consumed quota. Both now fill based on remaining quota and drain as it is consumed.
- When using multiple accounts for the same provider, displayed quota could belong to an account other than the one actively in use, and the "In use by" label appeared across all provider accounts. Studio now accurately identifies the account active in the session.
- For providers grouping multiple model families (such as Google Antigravity, which tracks separate counters for Gemini, Claude, and GPT), the chip now displays the counter for the active model family rather than the lowest across all families.
- Chip no longer reports "Quota exhausted" when an inactive account has an exhausted window while another account under the same provider retains available quota.

## [1.4.0] - 2026-09-02

### Added

- Instant queue mode selection when sending: while the agent is streaming, the submit button splits (split button) to send using default behavior or open a dropdown to force Steer or Follow-up mode, with `Enter` (default mode) and `Alt+Enter` (opposite mode) keyboard shortcuts.
- New queue preferences under "Settings → General" to select default submission behavior (Steer or Follow-up), message extraction modes (single or all at once), and interruption mode.
- "New chat" button in the right column header, with `Alt+N` shortcut.
- Quota popover can also display providers that `omp` cannot query on its own (e.g. those added via a plugin): describe the source in a JSON file under `%LOCALAPPDATA%/omp-studio/usage-sources/` specifying the command to run, and its quotas will appear alongside the others. Without that directory, behavior remains unchanged.

### Changed

- Queued message chips in chat are now read-only informational badges with contextual explanations, clearly indicating that messages already picked up by `omp` cannot be modified or reordered.

### Removed

- Removed queue configuration popover with gear icon from the chat composer and `Alt+Q` / `Alt+S` shortcuts, superseded by general settings and quick submission selection.
- Removed orphan, non-functional `Alt+Q Queue options` shortcut from the empty state of the task column.

### Fixed

- Reliable focus synchronization and direct typing in chat: smooth animated cursor shuts off promptly when the window or application loses focus, preventing false blank blinking; clicking anywhere in the input box area transfers focus to the textarea; typing does not intercept keys when modals or dialogs are open, preserving spacebar usage on interactive elements; and cursor position remains aligned during scrolling.
- Reliable completion of multiple-choice questions with custom option ("Other"): freeform text replies to multiple-choice questions are routed with the correct closing step, preserving the execution of the entire response plan for all wizard questions.
- Coalesced loading of models and providers: background initialization eliminates duplicate concurrent calls to `omp models` on application startup and eliminates reactive reload loops on error.
- Security and resilience of quota sources: strict path confinement with safe fallback for empty environment variables, streaming bounded output buffers for child processes, and defensive validation of numeric values in the quota popover.
- Unified form and unrestricted navigation for multiple agent questions (`ask`): the card receives and displays all questions from the initial prompt through immediate bidirectional enrichment as tool arguments arrive, allowing free navigation back and forth between steps and verifying summaries before final submission, eliminating fragmented cards and lost navigation across previous questions.
- Preservation of notes in multiple choices and strict delivery queue validation: adding notes to multiple-choice answers is correctly routed without generating phantom options for the agent, and queued automated steps are validated by method, option signature, and call ID before delivery to `omp`, halting the sequence with a clear warning on mismatch.
- Model menus display capabilities as icons: context window, eye icon for image support, and extended reasoning symbol appear next to each model, with effort levels in tooltips. Previously the expanded list spelled out "Vision" and "Reasoning" as text only in the task selector and displayed nothing in the chat quick menu.
- Advanced task options remain accessible even with long prompts: as the prompt box grows, the editor body scrolls rather than clipping the accordion, restoring access to all modes.
- Dropdown menus are no longer clipped: model picker, catalog role assignment menu, "Add provider" menu, and chat role, model, thinking, and send mode menus open above other content, flip when space below is insufficient, and scroll internally.
- Role fallbacks, primary model, quick cycle, and suggestion model only suggest models from actively configured and enabled providers, rather than the entire OMP catalog.
- AI suggestions for roles no longer propose models from unconfigured providers: validation evaluates against the genuinely available list, and custom providers defined in `models.json` (including local servers) are now included rather than systematically excluded.
- Panels and lists with bounded height scroll instead of truncating content: role list and role detail, provider list and provider detail, quick cycle drawer, subagent panel and drawer, project selector, and quota popover.

## [1.3.0] - 2026-09-01

### Added

- Full build and distribution support for Linux systems (x86_64): automated packaging for Debian (`.deb`) and universal portable (`.AppImage`) in GitHub Actions Nightly and stable Release channels with candidate promotion without recompilation, local build scripts, and POSIX shell fallback optimization.
- Suggested replies in composer: clickable chips above the input field that prefill the prompt with a click or via Alt+1, Alt+2, Alt+3; sending remains an explicit user action.
- New "Suggestions" settings section to create, edit, reorder, hide, or restore pinned suggestions.
- Suggestions generated by lightweight model at the end of each agent response, reading the latest message and offering up to three ready-to-use replies; disabled by default, with configurable model and limit.
- Fuzzy search in project file tree: search bar always accessible at the top of the FILE panel with instant filtering, matching character highlights in filename and path, rapid keyboard navigation (Arrows, Enter, Esc), and context menus on results.
- Fully customizable task directives and modes: new library under "Settings → Tasks & Agents" to create, edit, reorder, hide, or restore prompt modes (including Plan, Discussion, Minimal, and Research presets), configuring placement before or after main text.
- AI Assistant for directives: guided generation of new modes from natural language descriptions, prompt enhancement and refinement with change previews, and on-demand frequency analysis of recent project prompts to suggest useful new directives.
- Deterministic snapshots and controlled upgrades: each queued task freezes the exact directive version at creation time, with visual warnings and an "Update" button when the library contains a newer version.
- New "Appearance" section in Settings modal with visual grid gallery of all available themes (dark and light), real-time search, graphical preview with color swatches (background, accent, text), and active theme indicator with instant application.
- Advanced provider management and full plugin support: "Settings → Models → Providers" adopts a two-column layout dynamically detecting all built-in, plugin (such as Command Code), and custom providers, displaying enabled state, available model count, and associated accounts.
- Multi-account management with credentials and selective disconnection: transparent display of email, account ID, and organization/plan for each stored credential, with ability to disconnect individual accounts via confirmation dialog without invalidating the entire provider.
- Model catalog based on actually available models: "Catalog" tab organizes models by provider with contextual badges (context window, max output tokens, reasoning with thinking levels and costs), quick filters (Vision, Reasoning, Free), full-text search, and targeted catalog refresh.
- Terminal indicates status while launching: during environment startup, a muted waiting line replaces the black box with context-sensitive text (starting, resuming session, guided setup). Disappears automatically on first output and displays a diagnostic warning if the environment does not respond within ten seconds.
- Togglable file previews: for Markdown and SVG, the editor displays a three-state toggle in the top bar (code only, side-by-side code and preview, preview only) remembering preference per tab. `Ctrl+Shift+V` cycles through the three views.
- Editor tabs can be reordered by dragging, closed with middle-click, scrolled via mouse wheel, and show scroll arrows when open files exceed the tab bar; active tab always remains in view.
- New "Close All" option in tab context menu, with `Ctrl+Shift+W` shortcut.

### Changed

- Usage quota popover: active project indications per provider now display project name directly (e.g. "ContrattiImmobili"), eliminating redundant application prefix ("OMP Studio").
- Disabled automatic expansion of accordions and tool cards on error: steps remain compact and closed accordions display microcopy indicating failed tool and brief reason, reserving full expansion for manual click.
- Optimized build and release times: adopted Thin LTO and parallel code generation in Rust release profile, eliminated redundant chunks in Vite frontend build, and introduced Rust dependency caching (rust-cache) in GitHub Actions workflows, drastically reducing local and CI build times.
- Removed left highlight bar and bold styling on active section in Settings left column for cleaner, more uniform navigation.
- Moved theme selector from top bar (TopBar) to new dedicated Appearance section in Settings, removing badge and floating popover for a cleaner header.
- Radio button controls across the entire application redesigned with custom styling matching active theme (reactive ring and centered inner dot in brand color), refreshing update channel selector (in general settings and bottom bar update dialog, with dedicated tabs and "Recommended"/"Preview" badges) and project bar sorting options.
- Simplified description of "Last opened" sorting option in project bar settings, removing redundant "Historical behavior:" prefix.
- Editor tabs no longer have "Diff" button inside the tab: comparison with HEAD is now a top bar icon active only on foreground file, remaining in tab context menu as "Compare with HEAD". Tab shows filename in italic when unsaved changes exist and swaps dot with close button on hover so tab width never changes; active tab is marked by colored top bar.
- Editor Markdown preview uses same engine as chat: tables, fenced code blocks with syntax highlighting, nested lists, links, and blockquotes render properly where previously ignored.
- Slash commands `/login` and `/logout` support optional provider argument (e.g. `/login anthropic`, `/logout openai-codex`) to open Providers tab directly with target provider preselected.

### Fixed

- Confinement and security of file operations: blocked creation or renaming of paths with Windows drive prefixes (`C:`) or non-normal components outside project root, providing deterministic protection against accidental file loss.
- Resilient file search with Unicode characters: fuzzy matching properly handles variable-length expansion of lowercase characters (e.g. `İ`), eliminating index-out-of-bounds crashes and ensuring exact matching character highlights.
- Keyboard-accessible tree navigation: enabled full file tree exploration via ARIA standards (`role="tree"`, `role="treeitem"`, `aria-expanded`, roving tabindex) with smooth navigation (`Up/Down/Left/Right Arrows`, `Home`, `End`, `Enter`) and clear error display if moving to Trash fails.
- Secure storage of settings and API keys: atomic writes on macOS and Linux preserve restrictive `0600` permissions preventing accidental credential exposure in local filesystem.
- `studio_preview` tool bound to write permissions and anti-traversal: registered with explicit approval (`approval: "write"`), rejection of symlinks on `.gitignore` or `proto/` directory, and instant return of prototype save errors.
- Restored session history scrolling in chat: "Load earlier" button returns to displaying hidden entries in batches of 300 while preserving current scroll position without viewport jumping.
- Unified global shortcut listening: pressing `Alt+H`, `Alt+K`, or `F1` from chat, terminal, or editor opens shortcuts guide in a single keystroke without immediate dismissal from concurrent double toggles.
- Targeted model refresh without truncation: reload command for individual providers preserves models of other active providers, maintaining configured roles and quick cycles.
- Pipeline integrity and signature verification: restored Authenticode signing for Windows binaries and installers, deterministic Node version isolation in quality gate, and flat staging of cross-platform assets to guarantee SHA-256 checksum consistency across Windows, macOS, and Linux.
- Visual consistency of window controls on Linux: top bar disables Windows-style custom controls on Linux distributions, preserving native GTK/system decorations.
- PNG, JPEG, GIF, WebP, BMP, and ICO images visible again in editor: viewer no longer uses Tauri's `asset:` protocol (disabled by default and restricted to fixed paths), reading file bytes directly into a local blob. When reading fails, a descriptive error message appears instead of a blank box without explanation.
- `Ctrl+W` and `Ctrl+F4` close file tabs again: previously worked only with cursor inside text area and stopped functioning entirely after switching between preview and code files. Now valid across entire window except in terminal (where `Ctrl+W` erases word in shell) and text inputs, without closing window when no files are open. `Ctrl+S` received the same fix.
- Studio agent tools restored (`studio_diagram`, `studio_preview`, and `project_tasks`, with `/tasks` command): during terminal startup the extensions previously failed to load with warnings "Failed to load extension … Type.String is not a function" and "Type.Literal is not a function" due to schema builder changes in newer omp versions. Updated tool result formats to avoid "Tool returned an invalid result" rejections.
- Project tab reordering via drag & drop: restored dragging project cards in top bar when sort order is set to "Manual", resolving drag failure and window conflicts on WebView2/Chromium.
- Restored `/compact` and `/handoff` slash commands in GUI chat: resolved command palette freeze upon submit, added visual compaction progress feedback with animated line, immediate transcript and token count updates on completion, and clear warnings when history is too short.
- Compact update dialog for Nightly channel: abbreviated build ID nomenclature and made version display responsive in update modal, eliminating horizontal scrolling.
- Agent questions (`ask`) respond to clicks again: changing options after first choice previously had no effect, leaving checkmark on initial option and sending a different response to the agent.
- Up/Down arrow keys in single-choice questions move response selection, not just focus ring: previously users could scroll to desired option and confirm, while the recommended option was sent to the agent.
- In multi-question sequences, card displays the question the agent is actually asking, with "Question 2 of 3" and `Next` button in place of `Confirm`: previously initial question was repeated and subsequent answers were shifted by one position.
- Multiple-choice answers for a single question are sent in full: previously only first checked option was sent and same question reappeared.
- `Enter` on a multiple-choice question no longer empties card leaving agent waiting.
- Resuming chat from history immediately after launching Studio no longer leaves conversation blank: clicking a session while project process was still starting spawned a second process, attaching chat to wrong session (new, empty session) where messages never appeared despite agent responding with full history. User-selected resume now takes precedence, superseded process terminates rather than lingering in background, and transcript reconstructs on every new attachment.
- In multi-question forms, subsequent questions no longer mark as "ok" before being read: recommended option remains preselected as suggestion, but counts as answer only once question has been viewed. Summary indicates unseen questions and submission remains blocked until all are reviewed, preventing uninspected answers from being sent.
- Already submitted questions in an `ask` sequence remain visible in step bar, marked as "sent" and read-only: previously disappeared entirely, making remaining question numbering confusing.

## [1.2.1] - 2026-08-28

### Added

- Animated loading and smooth session reveal: loading spinners and staggered entry of items in session history, micro-indicators during search, and animated skeleton stream with soft transitions when resuming or opening sessions in GUI chat.
- New "Accessibility" section in Settings with toggle to disable interface animations and transitions, ensuring instant visual response with minimal resource consumption.
- Loading indicators and smooth transitions in Git panel (repository status and recent commits) and Rules tab during friction analysis.
- Smooth animated cursor in GUI chat input box: smooth, responsive travel during typing, navigation, and selection, with gentle resting pulse and respect for system reduced-motion preferences.
- New interactive wizard for agent questions (`ask`): tabbed navigation across multiple questions (`Left/Right Arrow`), optional notes or specifications for any answer (`N`), checkboxes for multiple choice with instant visual state, and final summary screen to review all answers before submission.
- Chat history renderer for `ask` tool displays all posed questions with selected choices, custom answers, and user notes.
- Project panel also opens via **right-click** on card (or `Menu` key): remains pinned until you choose a command, press `Esc`, or click outside. WebView context menu (with items like "Reload" and "Print") no longer appears anywhere in the app except in text inputs, editor, and terminal where needed for copy/paste.
- Uniform themed context menu across entire application: right-clicking in text inputs, code editor, terminal, and file tree opens a menu consistent with active theme, complete with icons, system shortcuts (`Ctrl+Z`, `Ctrl+Y`, `Ctrl+X`, `Ctrl+C`, `Ctrl+V`, `Ctrl+A`, `Ctrl+S`, `Ctrl+W`), and full keyboard navigation (`Up/Down Arrows`, `Home`, `End`, `Enter`, `Esc`).
- File and directory management from file tree: quick inline creation of files and folders, renaming, and moving to Trash with immediate editor tab updates, Git badge sync, and protection against losing unsaved changes.
- Editor tab context menu to save, open diff, copy path, reveal file in system file manager (File Explorer / Finder), close tab, or close others.
- New actions in project panel: copy path, open in terminal, open in external editor, new task, task auto-start toggle, move card, and close other projects.
- Project panel explains in one line what the agent is doing and, when a queued task cannot start, the reason it is blocked.
- New "Chat width" option in general settings: choose between centered layout with balanced margins for readability or full-column layout.
- New **Rules** tab in AGENT panel: lists project context files (`AGENTS.md`, `.omp/rules/*.md`, `CLAUDE.md`, `GEMINI.md`) and available project and global skills with name, `/name` command, and description. Clicking opens file in editor; external skills open in file manager. If project lacks `AGENTS.md`, a button creates a scaffolded file and opens it immediately.
- Rules tab identifies recurring corrections: when local history shows two or more identical requests (running tests, verifying builds, avoiding unrelated files), it suggests corresponding rules for `AGENTS.md` with exact line previews and Apply, Edit, and Ignore buttons. One suggestion at a time, counter on tab, and zero writes without user click.
- Task editor suggests frequently used models in project: "Frequently used" chips remember recent model + reasoning effort pairs, applying them with one click.
- Cost summary appears beneath selected model: remaining provider quota with reset windows and times in tooltip for subscriptions, price per million tokens for pay-per-use, plus an alert if the same model is active in another project.

### Changed

- Keyboard shortcuts summary (`Alt+H`, `Alt+K`, `F1`) is now a global modal available throughout Studio (GUI, Terminal, Editor, Bar), redesigned into two balanced columns with compact height, real-time search, and instant `Esc` dismissal.
- All Studio icons now use a unified design set (Lucide) replacing system emojis: consistent stroke, size, and theme color across Windows and macOS.
- Project color selection uses a color strip rendered in theme colors: each displayed swatch matches the exact card color. Replaced rainbow dot and browser color picker that promised sixteen million colors but preserved only one in forty thousand.
- Multiple-choice selection in `ask` tool replaces technical "Done selecting" text with dedicated "Confirm selection" button, allowing option selection with `Space` and confirmation with `Enter`.
- Default color swatches show actual card color in active theme rather than fixed tints differing from results.
- Project card no longer displays name tooltip: name and path are already visible in panel.
- Project panel uses fixed width: long prompt queued tasks no longer stretch it past screen edges.
- Panel is no longer clipped by project bar, flips upward when bottom space is tight, and stays anchored to card while scrolling project bar.
- Right-click opened panel supports keyboard navigation and restores focus to card upon closing.
- Reasoning effort slider uses a filled pill in theme color: level dots no longer have text labels and magnetically snap during dragging.
- Reasoning slider chip displays only level identifier (minimal, low, medium, high, xhigh, max, auto, off), removing dedicated token counts and numbers.
- New task editor immediately displays model and reasoning effort of default role rather than remaining blank until role adjustment.
- Project bar overhauled: each card shows a dot in project color with abbreviation, and active project expands card to display full name. Color identifies all projects including closed ones, removing solid colored rectangles at top of screen.
- Active project name is no longer written in center of bar: contained within its card, written once.
- Card status indicators updated: pulsing amber ring indicates project **awaiting response**, while active work is indicated by solid dot and highlighted abbreviation with small spinning arc on active card. Previously all working projects animated while the one needing attention remained static.
- Project without active agent dims: neutral dot and muted abbreviation without disappearing from bar.
- Card flashes once in project color on agent status change: noticeable peripheral feedback even while reading terminal.
- Queued task counter embedded in active project card rather than floating badge: maintains four standard styles, with total across projects continuing in "Queue" chip.
- "Agent status dot" setting renamed to "Agent status badge", controlling status rings; "Card label" renamed to "Name on cards", controlling full name visibility on active or all cards.
- Model list in task editor includes only models genuinely usable with configured credentials via direct `omp` query, rather than entire provider catalog.
- Selected model legible at a glance: provider above, model name below, and three capability icons for context window, images, and reasoning replacing text labels.
- Selected model and reasoning effort in tasks are strictly applied to GUI chat session: if requested model is unavailable, task stays queued with error rather than launching silently with a different model.
- Task configuration verified before launch on terminal surface: if `omp` session uses another model, task stays queued explaining alignment needed, as terminal cannot dynamically change session models.

### Fixed

- Guided `omp` installation strictly verifies official SHA-256 cryptographic digest before replacing binary: if check fails or digest is unavailable, existing executable remains untouched.
- Secure atomic saving of models and providers configuration: writes preserve all fields not managed by Studio and prevent file corruption on power loss or I/O failure.
- Native window and top bar optimized for macOS: restored system traffic light buttons adhering to Apple conventions, eliminating duplicate Windows-style controls and ensuring proper drag area.
- Fixed Nerd Font installation on macOS under `~/Library/Fonts`, making it available to external shells without Linux utilities.
- First-run wizard waits for saved projects to load before deciding to open, preventing wizard appearance for users with existing projects.
- Agent questions (`ask`) require explicit choice for each step: eliminated automatic fallback to first option and disabled advancing on empty custom answers.
- Question wizard answers strictly associate with specific active request, preventing accidental leakage of residual answers to subsequent requests.
- Safe launching of external editors and terminals: project paths passed as structured arguments without intermediate command shells, and external links restricted to authorized web protocols (`https:`, `http:`, `mailto:`).
- Support for case-only file and folder renaming (e.g. `appunti.txt` → `Appunti.txt`) on macOS APFS filesystems.
- Atomic protected writes to task queue `.omp/tasks.json`, eliminating data loss risk during concurrent edits.
- Resilient recognition of session-not-found errors from `omp`, restoring chat properly even with heterogeneous text formatting.
- Keyboard accessible navigation with ARIA standards (`role="listbox"`, `role="tablist"`, `role="tree"`) across question wizard, project bar, and file tree.
- Startup time and initial bundle size optimizations: Monaco Editor and Mermaid load on demand only when respective surfaces are rendered.
- Updated frontend security dependencies and cleared vulnerabilities in application runtime.
- Opening theme picker or sort menu in top bar no longer turns Studio window solid gray: backdrop under popovers was a full-window button inheriting system gray background and borders. Fixed same issue for project picker and queue drawer.
- Switching between GUI chat and terminal with zero-message session no longer shows bare shell with "Session not found": session resumed only if disk transcript exists, otherwise surface initializes a fresh session.
- Removed rigid 65-character paragraph limit in chat Markdown that caused premature text wrapping leaving empty space beside tool cards.
- Session history opens instantly instead of taking over a minute: Studio previously read the start of every transcript across projects (hundreds of files, tens of megabytes); now reads only header line and caches it.
- Switching projects no longer briefly flashes previous project history: late-arriving responses discarded and old list clears immediately.
- Resuming session from history in GUI chat works reliably again: chat no longer hangs on "OMP starting..." with empty transcript, reloading actual messages of resumed session. Applied same fix when switching between TERMINAL and GUI.

## [1.2.0] - 2026-08-26

### Added

- Project tasks live in `.omp/tasks.json` within each project: stored alongside code, self-excluded from git, and existing Studio tasks are migrated automatically.
- Studio and terminal share the exact same queue in real time: additions on one side immediately appear on the other without write conflicts.
- New `/tasks` command in terminal: full-screen overlay to browse tasks with arrows, toggle status with `Space`, add with `A`, delete with `D`, reorder with `J`/`K`, and launch with `Enter`.
- Agent manages project queue autonomously via new `project_tasks` tool (list, add, edit, delete, reorder), available in all sessions.
- Tasks feature genuine states—in progress, completed, abandoned—with visual indicators in agent panel and queue drawer.
- New sectioned task editor: prompt at center, role profile selection (`smol`, `default`, `slow`, `plan`, custom), reasoning effort slider, and "Save & close" (`Esc`) / "Save & run now" (`Ctrl+Enter`) buttons.
- Quick task directives: Plan Mode, Discussion & Requirements, Minimal Solution, and Online Research, with optional inclusion of editor context (open files, selection, cursor position).
- Visual attachments in prompts: paste screenshots with `Ctrl+V`, drag and drop files, or choose files via button in both task editor and chat.
- Automatic completion for `/` commands with list of installed skills, distinguishing Studio commands from agent commands.
- Unified cross-project queue view (`Ctrl+Alt+T`, or top bar chip with pending task total): launch prompts for other projects without switching workspaces and view diagnostic reasons when projects are not ready.
- Automated queued task launch, toggleable per project, starting only when agent is genuinely ready.
- Configurable project bar: manual order, last opened, task priority, or alphabetical, with pending task counters in four styles and immediate launch previews on hover.
- Quick role switching in chat (`Ctrl+P` and `Alt+R`) between `default`, `plan`, `smol`, `slow`, `vision`, `task`, `commit`, and `advisor`, with associated model and reasoning level.
- Clickable file paths across entire chat: open files directly in editor from tool chips, markdown links, or code blocks.
- Agent execution sequences grouped into a single collapsible block with timer, keeping final responses front and center.
- All `/` commands and skills work in GUI chat, including session operations (`/login`, `/logout`, `/copy`, `/fork`, `/tree`, `/sessions`, `/drop`).
- Chat displays agent startup state and queues prompts submitted during initialization, dispatching them once ready.
- Editor context attached to messages becomes a clickable chip with collapsible preview rather than raw text in speech bubble.
- First-run guided setup: Studio detects missing prerequisites, downloads and installs `omp`, configures Git Bash, installs monospace font, and hosts credentials and model setup in a secure tab.
- "⚠ Setup" chip in top bar when configuration is incomplete, allowing reopening setup wizard at any time.
- System notifications on Windows 10/11 and macOS when agent requests attention or completes a task with app in background, with direct click to affected project.
- Visual badge on app icon: flashing red dot on Windows taskbar and numbered badge with bounce in macOS Dock.
- New "Notifications" settings section: toggle, summary or full text, icon alert, sound alert, and test notification dispatch.
- Unified Settings center (`Ctrl+Alt+,`) with six sections: General, Notifications, Project Bar, Workspace, Tasks & Agents, and Models.
- Customizable editor and terminal—font family, font size, minimap, word wrap, tab size, line numbers, scrollback, bell, and cursor style—applied immediately without restarts.
- New task defaults configurable globally and overridable per project.
- Dedicated usage panel window with critical quotas, reset countdowns, 24-hour trends, and estimated burn rate.
- Dedicated preview for SVG files opened in editor.
- Helpful empty states in workspace and agent panel with suggested actions and keyboard shortcut grids.
- Consistent system alerts explaining error causes with retry buttons, replacing blank or stuck "Loading" panels.
- New application icon for Windows and macOS.

### Changed

- Faster startup and smoother streaming: bundle split across editor, terminal, and diagrams; updates synced to display refresh rate; binary compiled with full optimizations.
- Reorganized task editor and chat: prompt centered, advanced options in collapsible panel with summary, unified action buttons.
- More readable chat transcript: indentation and luminance replacing decorative colored borders, no height limits on code blocks, prose capped at 65 characters per line.
- Block appearances, expansions, and dismissals feature fluid animations, automatically disabled when system requests reduced motion.
- Chat executes standard commands (bash, write, edit, eval) directly without approval prompts, aligning with terminal behavior.

### Fixed

- Accessibility: labels on all controls, `Tab` contained within modals and drawers, `Esc` dismissal, compliant contrast ratios, and screen reader announcements for agent state changes.
- Closing tabs or application terminates all child processes: no orphan background processes.
- Stop button cancels agent instantly (`Esc`, `Alt+C`, `Ctrl+C`).
- History unifies disk sessions and timeline, ensuring sessions spawned from tasks resume cleanly.
- Eliminated message desynchronization when attaching to running sessions.
- Usage panel no longer flags inactive projects and cleans up lingering records.
- Chat remains pinned to bottom during streaming and auto-scrolls when nearing bottom.
- Editor preserves scroll position and cursor location per file when switching tabs or projects.
- Corrected double focus ring on prompt, textarea height after submit, command palette help bar, duplicate pasted images, and spurious startup warnings.
- `omp` update check reads correct version even when output contains ANSI color codes, handling network failures gracefully.
- Nightly channel: updates always present installer for announced build, removing older build installers upon release.

### Security

- SVG previews and HTML prototypes open in an isolated container without scripts or app access, sanitizing content prior to rendering.
- Studio update rejects packages lacking verified SHA-256 digests, re-verifying disk files immediately prior to execution and deleting temporary files.
- `omp` installation aborts if digest published on GitHub does not match downloaded file.
- `omp` databases open in read-only mode without write or lock capabilities, ensuring queries never block UI.
- All requested paths resolved and validated within project root, preventing traversal via `..` or symlinks.
- Interface exposes only commands declared in application permissions; Studio registers OS identity on Windows for system notifications.

## [1.1.0] - 2026-08-24

### Added

- GUI chat displays useful initial state and full slash command palette with signatures, aliases, descriptions, and subcommands.
- FILE, GIT, quota, and preview panels display genuine errors with retry options instead of remaining empty or stuck on "Loading".
- Updates support stable and Nightly channels, the latter receiving cutting-edge builds automatically without exposing stable users.

### Changed

- Responses, reasoning, and tool outputs stream progressively in Markdown while keeping view pinned to bottom.
- Tool cards display paths, options, tasks, and structured data during execution; errors feature distinct visual state.
- Dialogs, menus, and shortcuts respect active focus, close with `Esc`, and utilize interface semantic layers and colors.

### Fixed

- GUI surface no longer freezes when omp publishes session ID: submission, transcript, and menus remain responsive.
- Assistant messages, streaming deltas, and tool results appear in transcript rather than remaining invisible or perpetually pending.
- Slash commands execute once with `Enter`; commands unsupported in GUI explicitly guide user to TERMINAL tab.
- `Enter` in composer no longer accidentally approves tool calls while confirmation prompts are visible.
- Switching between GUI and TERMINAL preserves same session bidirectionally, and closing projects terminates corresponding omp process.
- Long-running sessions do not drop valid RPC requests due to unkeyed responses, and shell commands benefit from extended timeouts.

## [1.0.1] - 2026-08-24

### Fixed

- GUI tab remains usable when resumed session no longer exists: automatically opens new chat instead of leaving `omp` terminated.

## [1.0.0] - 2026-08-24

### Added

- Second native surface for agent: right column becomes tabbed `TERMINAL | GUI`, with explicit handoff and session preservation via `--resume`.
- Native Svelte 5 client driving `omp --mode rpc-ui` over stdio NDJSON with Rust transport providing delta coalescing and protocol v2 chunk reassembly.
- Native transcript with markdown rendering, collapsible reasoning blocks, 30 dedicated cards for system tools, subagent management, and todo tracking.
- Structured approval gate with configurable policy (`ask-writes`, `ask-all`, `yolo`) in settings panel, persisted locally without touching `~/.omp`.
- Intelligent slash command interception and prompt queue management with steer/follow-up toggle.

## [0.9.0] - 2026-08-24

### Added

- Each project includes a reorderable prompt queue: a task launches a clean session, automatically transitions to history, and maintains the `TASK` badge.
- Historical sessions can be resumed with a click within the same terminal, without restarting the `omp` process.

### Fixed

- Studio updates no longer suggest installers intended for different operating systems when compatible packages are missing from release assets.
- New releases publish only after generating both Windows x64 installers and universal DMGs for Intel and Apple Silicon Macs.

## [0.8.1] - 2026-08-21

### Changed

- Terminal on macOS treats Option as Meta: `omp` Alt shortcuts (such as Option+P for model picker) function properly instead of inserting Italian layout special characters.

### Fixed

- Terminal on macOS displays Nerd Font icons again: Studio now bundles its own monospace font with Nerd glyphs, removing reliance on WebKit system font matching which rendered private-use glyphs as boxes on macOS 27.

## [0.8.0] - 2026-08-21

### Added

- New `studio_preview` agent tool: enables `omp` to build UI component prototypes (React, Tailwind CSS, Lucide) and open them immediately in the interactive sandbox in the center column during vibecoding.
- Automatic persistence of generated prototypes in project `proto/` folder, with automatic addition to `.gitignore` to keep working tree clean.
- Support for live rendering and hot compilation of TSX/JSX components, source code viewer with quick copy button, and viewport switcher (Desktop, Tablet, Mobile).

## [0.7.1] - 2026-08-21

### Fixed

- The `studio_diagram` tool for diagram whiteboard is now loaded automatically in every `omp` session started by Studio: no longer necessary to pass the extension manually via `-e`.

## [0.7.0] - 2026-08-21

### Added

- New GIT panel in left column: displays current branch, uncommitted modified files (with added/removed line counts), latest agent commit, and recent history. Clicking a file opens side-by-side diff in editor even for committed changes—eliminating manual hunting for files modified by agent commits.
- Branch switching and new branch creation directly from GIT panel, with automatic guardrails when uncommitted changes exist.
- Recent agent sessions appear in GIT panel timeline: click to resume them in project terminal with `--resume`.
- Diagram whiteboard: agent can use `studio_diagram` tool to render Mermaid diagrams in central column with zoom support, replacing terminal ASCII art.
- Live sandboxed preview for HTML files: "Preview" button in editor opens interactive prototype (desktop/tablet/mobile) within the app, isolated from the rest of the system.

## [0.6.5] - 2026-08-20

### Changed

- Redesigned model recommendation logic for operational roles: top priority given to Tier 1/Top ELO models from flat-rate subscription accounts (OAuth flat) for primary roles, with cross-provider zero-cost safety nets.
- Integrated real-world throughput metrics (tokens/sec measured by `agent.db`) for optimal fast role selection (`smol`, `commit`).
- Comprehensive unexpected cost protection: automatic exclusion of pay-per-token models not covered by user subscriptions.
- Enriched suggestion chips and tooltips with badges for estimated Coding ELO, measured effective throughput (tok/s), subscription provider status, and zero-cost fallbacks.
- Introduced deterministic fallback engine based on ELO matrix providing instant, resilient recommendations during AI engine latency or outages.

## [0.6.4] - 2026-08-20

### Added

- Intelligent model recommendation for OMP operational roles based on background one-shot AI analysis: contextual selection of optimal primary models and cross-provider fallbacks to ensure resilience against rate limits (429) and outages.
- Reactive cache for AI recommendations with staleness pre-filtering and on-demand re-analysis button.

## [0.6.3] - 2026-08-20

### Changed

- Redesigned OMP operational roles management in models modal with two-column Master-Detail layout and dedicated Quick Cycle drawer (Ctrl+P).
- Introduced 1-click intelligent suggestions based on active catalog for primary models and fallbacks of each role.
- Replaced reasoning dropdown with new interactive stepped ReasoningSlider component featuring snapping, keyboard support, and visual token budget readout.
- Reorderable, enhanced fallback chain management with provider badges, context/capability metrics, and redundancy warnings.

## [0.6.2] - 2026-08-20

### Changed

- Migrated from standard Windows .msi installer to lightweight per-user NSIS (.exe) setup (`currentUser`), eliminating administrator prompts (UAC) and speeding up initial installation.
- Fully silent in-app updates: application runs background setup with automatic restart without launching external wizards.
- Complete redesign of model and role management interface: removed decorative emojis and non-compliant semantic colors in favor of monochromatic typographic badges, system tokens, and clean SVG icons.
- Unified persistence model in model management: added draft support for custom providers with protection against losing unsaved changes on modal close.
- Accessibility and keyboard navigation in model picker and system modals: added WAI-ARIA semantics (`role="dialog"`, `role="tablist"`, `role="listbox"`), arrow key support in model dropdowns, and `Esc` dismissal.
- Extended rapid fallback assignment in catalog to all 8 OMP operational roles.

## [0.6.1] - 2026-08-19

### Added

- Added "Recheck" button in header and footer of OMP Studio update modal to check GitHub for newer versions at any time, bypassing HTTP cache.

## [0.6.0] - 2026-08-19

### Added

- Full OMP provider, model, and role management integrated into GUI: dedicated modal accessible from top bar or via `Ctrl+Alt+M` (`Ctrl+Alt+,`).
- Visual model assignment to OMP operational roles (`default`, `plan`, `smol`, `slow`, `vision`, `task`, `commit`, `advisor`), reasoning/thinking level, and quick cycle sequence ordering (`Ctrl+P`).
- Streamlined fallback chain management per role with quick add, remove, and priority reordering for reserve models.
- Intelligent, automatic detection of new model versions: dedicated button to check for updates (e.g. `opus-5` → `opus-5.1`, `gemini-3.6` → `gemini-3.7`) with comparative summary dialog and bulk apply to confirmed roles.
- OMP model catalog explorer with full-text search, provider and capability filters (Vision, Reasoning), technical specifications, and quick role assignment action.
- Supported provider management (toggle activation and authenticated credentials state) and visual configuration of custom providers and endpoints (OpenAI-compatible, local Ollama, proxies) in `models.json`.
- Instant restart button for OMP sessions in open project terminals to apply model configuration changes immediately.
- Detection of providers and models used by `omp` subagents and fallbacks in usage popover, indicating active project beneath each active provider.

## [0.5.1] - 2026-08-19

### Added

- Syntax highlighting for SQL files and configuration/script formats (.sql, .xml, .config, .csproj, .vbproj, .props, .targets, .resx, .py, .yaml, .toml, .ini, .sh, .ps1, .bat) in Monaco Editor.
- Automatic recognition and direct clicking for file paths and names in the terminal (e.g. "agents.md", relative/absolute paths, Git diffs, snapshot tags `[file#tag:line]`, and line numbers `:line:col`) to open them directly in the editor.

### Fixed

- Web links clicked in the terminal open properly in the default system browser via the opener plugin.

## [0.5.0] - 2026-08-19

### Added

- Reset countdown displayed for each limit in the usage popover (e.g. "· in 1h 25m"), with exact date and time in the tooltip.

### Changed

- Active project indication in usage popover is displayed once beneath provider header rather than under each individual limit bar.

### Fixed

- Status dot on project cards in top bar (completed or attention required) is no longer clipped by the rounded border.
- Refresh animation in usage popover rotates solely the inner icon without spinning the entire button.

## [0.4.0] - 2026-08-17

### Added

- Check and install OMP Studio updates directly in-app from bottom bar, with verification from GitHub Releases, percentage and speed tracking for downloads, release notes display, and restart to install.

### Changed

- Long lines in editor no longer soft wrap: they scroll horizontally while keeping line numbers visible.
- Active project indicator in usage panel displays only project names.

## [0.3.1] - 2026-08-13

### Added

- Complete cross-platform support for macOS (Apple Silicon and Intel): native PTY shell ($SHELL zsh/bash), automatic `omp` binary resolution, keyboard shortcuts with `Cmd` (⌘), and POSIX path handling.
- Automatic injection of user binary paths (`~/.bun/bin`, `~/.cargo/bin`, `/opt/homebrew/bin`, etc.) into `$PATH` for PTY sessions on macOS.

### Fixed

- Fixed `libsqlite3-sys` compilation error with recent versions of Rust compiler.
- Resolved V8 memory limit during Monaco Editor frontend build.

## [0.3.0] - 2026-08-03

### Added

- Open multiple files in same project as editor tabs, with diff and close on each tab; `Ctrl+W` and `Ctrl+F4` close active file.
- Rename projects and set multi-character custom abbreviations from the project card.

### Changed

- Theme switcher separates light and dark themes into two tabs, reopens on last used tab, and displays applied theme name beside color.
- Automatic project colors now follow active theme palette and luminance; manual choices remain unchanged.
- Project path in project card is ellipsized without overflowing border.

## [0.2.1] - 2026-08-03

### Added

- Added 48 built-in light themes from `omp`, separated from 52 dark themes in switcher; selection updates shell, editor, terminal, and `omp` sessions together.

### Changed

- Recognizes `theme.light` on startup when `theme.dark` is not set.

## [0.2.0] - 2026-08-03

### Added

- Usage panel opens and closes with `Ctrl+Alt+U`, keeping hands on keyboard. Shortcut is also displayed in button tooltip.
- Under each usage panel bar, active consumers are displayed—for example "In use by: OMP Studio · AreaIT, Windows Terminal · GestioneFlotta"—so you know immediately if another window is driving usage. If unused, nothing is shown.
- Theme picker in top bar: 52 dark themes from `omp`, with filtering. Updates Studio and TUI colors simultaneously, which now start from the same theme. Studio automatically adopts theme chosen in `omp` on startup.
- `Ctrl+click` on file path printed by agent opens it in editor at indicated line. Paths outside project directory are ignored.

### Changed

- Quieter interface: agent states no longer use colored luminous glows or green and blue. Only a ring and dot remain in two colors—crimson when working or finished, amber when awaiting response.
- Top bar no longer expands on hover: tabs, logo, and spacing stay fixed. Now 48px high with proportional tabs and logo.
- Single colored project at a time: active tab is filled with project color, others are neutral with only initial letter tinted. Previously every open project was a saturated block.
- Single continuous animation across the entire app instead of seven: gentle pulse on "working" tab, redesigned to avoid keeping GPU busy at idle.
- Path in tab card is truncated in center rather than scrolling back and forth: tail of path is the relevant part.
- Interface colors and radii derive from a small set of constants, so states like "hovered row" or "selected row" behave consistently across every panel, including above terminal and inside popovers.
- Columns separated by background contrast rather than border lines: removed vertical dividers and borders below headers. Tree rows fade when passing under headers, and draggable divider appears in crimson only on hover.

### Removed

- Background blur behind dialog windows: caused continuous repainting of underlying terminal without adding information.

## [0.1.0] - 2026-07-30

### Added

- First public release: multi-project desktop shell for the `omp` agent, featuring integrated terminal, file tree, editor, and usage panel in a single window.
- Project bar at top: each project is a tab with its own persistent terminal, automatically sorted by last used, with customizable color (eight-tone palette or free picker).
- Agent status visible at a glance on tab and in bottom bar: idle, working, awaiting response, completed.
- Project selector via `+` button or `Ctrl+Alt+N`: lists folders in repository root indicating already open projects, and allows browsing others.
- File tree with icons by type, Git status indicators (modified, added, untracked, removed, renamed), and automatic updates when agent modifies files.
- Monaco Editor with side-by-side Git diff, gutter markers for modified lines, unsaved changes indicator, and saving via `Ctrl+S`. Each project remembers its open file.
- Live preview for Markdown and SVG beside editor with draggable divider, and dedicated image viewer with zoom, pan, and 1:1 reset.
- Full-text search and listing of agent sessions, allowing resumption of interrupted work without manual searching.
- Usage panel with remaining quota per provider, manual refresh, last updated timestamp, and animated fill bars.
- Check and install `omp` updates from bottom bar with confirmation, logs, and restart prompt.
- Native window controls integrated into top bar with window position and size restoration on launch.
