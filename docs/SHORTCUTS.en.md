# Keyboard Shortcuts

*Italiano: [SHORTCUTS.md](SHORTCUTS.md) · English: this file*

OMP Studio passes standard keys and conventional shortcuts (including those with `Ctrl` and `Alt`) directly through to the PTY terminal, except when focus is inside the Monaco editor. In that case, file management shortcuts operate only on the active file without intercepting terminal input.

Global shortcuts captured by the application live behind the **`Ctrl+Alt`** modifier, tab switching **`Ctrl+Tab`**, and the **`Alt+H` / `Alt+K` / `F1`** help cheat sheet, avoiding conflicts with primary `omp` key combinations.

**On macOS** the GUI surface shortcuts listed as `Alt+…` are used with **`Control+Option`** (`⌃⌥R`, `⌃⌥N`, `⌃⌥1`…): Option alone types characters such as `€`, `ç` and `ñ`, and Studio does not intercept it. Since global shortcuts also use `Control+Option`, the two families are told apart by focus: with the cursor in the composer the composer shortcut applies (`⌃⌥N` = new chat), elsewhere the global one does (`⌃⌥N` = new project).

| Shortcut | Context | Action |
|---|---|---|
| `Alt+H` / `Alt+K` / `F1` | Global | Opens the keyboard shortcuts cheat sheet with 2-column layout and search filter |
| `Ctrl+Alt+N` | Global | New project (opens folder picker) |
| `Ctrl+Alt+K` | Global | New task in active project |
| `Ctrl+Alt+S` | Global | Open a Scratchpad chat (temporary, `--no-session`) |
| `Ctrl+Alt+P` | Global | New free-idea Lab prototype |
| `Ctrl+Alt+U` | Global | Toggle quota & token usage panel |
| `Ctrl+Alt+,` | Global | Open Studio Settings (General, Project Bar, Editor & Terminal, Tasks & Agents, Models) |
| `Ctrl+Alt+M` | Global | Open Settings directly to the Models section (Roles, Catalog, Providers) |
| `Ctrl+Alt+D` | Global | Open Studio Doctor (environment & AI provider self-diagnostics) |
| `Ctrl+Alt+T` | Global | Toggle multi-project pending task queue drawer |
| `Ctrl+Alt+A` | Global | Switch between TERMINAL and GUI surfaces preserving the session |
| `Ctrl+Alt+B` | Global | Toggle left sidebar (Files, Git, Agent) |
| `Ctrl+Alt+L` | Global | Cycle window layout mode (`Auto` → `Horizontal` → `Vertical`) |
| `Tab`, then `←` / `→` or `↑` / `↓` | Focused panel separator | Resize by 10 px along the separator's axis; `Shift` increases the step to 40 px |
| `Home` / `End` / `Enter` | Focused panel separator | Minimum / maximum / default size (same as double-click) |
| `Ctrl+Alt+C` / `Ctrl+Alt+R` | Global | Open and close the Companion window |
| `Ctrl+Tab` | Global | Switch to next open project, in project bar order. A project on several machines counts once and opens on the copy waiting for an answer, otherwise on the last used one. Works with the cursor in the composer |
| `Ctrl+Shift+Tab` | Global | Switch to the previous open project. Works with the cursor in the composer |
| `Ctrl+1` … `Ctrl+8` / `Ctrl+9` | Global | Open the project at that position in the bar; `Ctrl+9` opens the last one. Holding `Ctrl` alone for a moment shows the numbers on the tiles. On macOS `⌘1` … `⌘9` |
| `Ctrl+Alt+Arrow Down` / `Ctrl+Alt+Arrow Up` | Global | On a project open on several machines, switch to the copy on the next or previous machine; offline machines are skipped |
| `Ctrl+Alt+Arrow Right` | Global | If the active project has secondary lanes, switch to the next lane; otherwise switch to the next open project |
| `Ctrl+Alt+Arrow Left` | Global | If the active project has secondary lanes, switch to the previous lane; otherwise switch to the previous open project |
| `Ctrl+Alt+Shift+Arrow` | Global | Move active project tile left or right (manual reordering) |
| `Ctrl+P` | GUI Surface | Sequentially cycle through configured roles (`default` → `plan` → `smol`...) |
| `Ctrl+B` | GUI Surface, "Aside" box | Opens and closes the side question box (`/btw`) above the composer; in the box `Enter` sends, `Shift+Enter` adds a line, `Esc` closes it and the question carries on in the tray. On macOS also `⌘B` |
| `Alt+R` | GUI Surface | Open quick role selector with filter and navigation |
| `Alt+P` | GUI Surface | Open model catalog with quick filter and keyboard navigation |
| `Alt+M` | GUI Surface | Open thinking (reasoning) level selector menu |
| `Alt+T` | GUI Surface | Directly cycle thinking level (`off` → `max`) |
| `Alt+C` | GUI Surface | Stop response in progress or clear typed text; if the agent does not stop, pressing again forces it to stop |
| `Ctrl+C` | GUI Surface | Interrupt streaming response (when no text is selected); if the agent does not stop, pressing again forces it to stop |
| `Alt+E` | GUI Surface | Focus Composer input field |
| `Alt+N` | GUI Surface | Open new chat in active project |
| `Alt+Shift+P` | GUI Surface | Toggle the chat Plan mode (same as `/plan` and the composer "Plan" pill; in the Terminal omp's own `app.plan.toggle` applies). On Mac `Ctrl+Option+Shift+P`. Not available in the Lab |
| `1` … `4` | Plan approval panel | Pick the execution path (new session, new lane, compact and continue, keep context) |
| `Ctrl+Enter` | Plan approval panel | "Approve and run" on the selected path |
| `/` | GUI Composer | Open available slash command palette |
| `@` | GUI Composer, task editor, Companion | Open the project file palette; in the Companion after `#project` |
| `#` | Companion | Pick the task's destination project |
| `Alt+1` … `Alt+6` | GUI Composer | Pre-fill composer with suggestion at that position (does not send) |
| `Enter` | GUI Composer | Send with default mode; when palette is open, selects highlighted command |
| `Alt+Enter` | GUI Composer | Send with alternate queueing mode (opposite of default) |
| `Shift+Enter` / `Ctrl+Enter` | GUI Composer | Insert new line |
| `Esc` | GUI Composer | Close palette/menu/help modal |
| `Enter` | Composer in repeat mode (`/loop`) | Start the repeat (`Shift+Enter` adds a line) |
| `Esc` | Composer in repeat mode (`/loop`) | Close the pill menu or leave repeat mode; once started, pause the repeat at the end of the round |
| `Alt+I` | Lab preview | Toggle "Point" (Point and draw); `Shift+click` adds the element to the open note, `Esc` exits |
| `Ctrl+0` | Focused Diagram | Fit diagram to window |
| `←` / `→` / `Esc` | Studio Design, open board | Previous / next board; `Esc` returns to the grid, like a double-click outside the board. Inside a prototype they work if the prototype does not use them |
| `Ctrl+PgUp` / `Ctrl+PgDn` | Studio Design, open board | Previous / next board, even while typing in a field. On Mac `Ctrl+Fn+↑` / `Ctrl+Fn+↓` |
| `Ctrl+O` | Editor / Global | Opens one or more files using the system file picker |
| `Ctrl+S` | Editor | Save current file and notify |
| `Ctrl+W` | Editor | Close current file |
| `Ctrl+F4` | Editor | Close current file |
| `Right Click` / `Menu` / `Shift+F10` | Project Tile | Open project panel and pin it (replaces default WebView context menu) |
| `Right Click` / `Menu` / `Shift+F10` | Text Fields / Inputs | Open edit context menu (Undo, Redo, Cut, Copy, Paste, Select All) |
| `Right Click` / `Menu` / `Shift+F10` | Code Editor | Open Monaco context menu (Undo, Redo, Cut, Copy, Paste, Select All, Save, Diff) |
| `Right Click` / `Menu` / `Shift+F10` | Open Tabs | Open tab context menu (Save, Diff, Copy Path, Reveal in File Explorer/Finder, Close, Close Others) |
| `Right Click` / `Menu` / `Shift+F10` | File Tree (File/Folder/Root) | Open file or folder context menu (New File/Folder, Refresh, Open in Terminal, Reveal in File Manager, Rename, Move to Trash) |
| `Right Click` / `Menu` / `Shift+F10` | PTY Terminal | Open terminal context menu (Copy, Paste, Select All, Clear Buffer) |
| `Arrow Down` / `Arrow Up` / `Home` / `End` | Open Context Menu | Cycle through context menu items |
| `Enter` / `Space` | Open Context Menu | Execute selected menu item |
| `Esc` | Popover / Dialog | Dismiss open modal dialog |

*Note: inside the terminal, `Ctrl+S`, `Ctrl+W`, and `Ctrl+F4` do not handle editor files: they are passed through to the agent if supported, or remain subject to native terminal behavior.*

*Note on prompt suggestions: `Alt+1` … `Alt+6` numbering is positional: fixed suggestions occupy the first slots, model-generated suggestions are appended, and on-screen chips never shift numbers when new dynamic suggestions arrive.*

Panel sizes are saved per project and Git branch; each Lab prototype has its own profile. Horizontal and vertical proportions remain independent. Shrinking the window adapts the display without overwriting preferred sizes.

Switching between Terminal and GUI resumes chat history but restarts the process. A live process or pending input requires confirmation because running work and in-memory tool, kernel, or browser state may be lost. Cancel does not interrupt the session.
