// Guida di design consegnata all'agente dagli strumenti (SD-022, SD-012).
//
// Studio non ricopia i documenti del progetto: indica quelli correnti, con
// l'indice, cosi' una guida vecchia non puo' piu' prevalere (`.omp/preview.md`
// era una copia ferma al giorno in cui il progetto era stato aperto).
// Priorita': richiesta e preferenze dell'utente, DESIGN.md e PRODUCT.md, stile
// reale del progetto, base di Studio.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";

const RULES_FILE = join(".omp", "design-rules.md");
/** Sotto questa misura un documento arriva intero, sopra solo l'indice. */
const INLINE_BYTES = 6_000;
const MAX_HEADINGS = 70;
const MAX_SOURCES = 14;
const MAX_FILES = 60_000;

const RULES_HEADER = `# Design rules
<!-- Used by Studio Design. Edit freely: keep the P-/T- ids, one rule per line. -->
`;
const SECTIONS = { preference: { title: "## Preferences", prefix: "P" }, translation: { title: "## Translation to the app", prefix: "T" } } as const;
export type RuleSection = keyof typeof SECTIONS;

function text(path: string): string | null {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return null;
	}
}

/** La copia della corsia, se c'e'; altrimenti quella del progetto principale (`.omp` spesso e' ignorata da Git). */
export function rulesPath(cwd: string, mainRoot: string): string {
	const own = join(cwd, RULES_FILE);
	return existsSync(own) ? own : join(mainRoot, RULES_FILE);
}

export function readRules(path: string): string | null {
	return text(path);
}

/** Aggiunge o toglie regole mantenendo gli id: un id tolto non si riusa finche' ce n'e' uno piu' alto. */
export function editRules(path: string, add: ReadonlyArray<{ section: RuleSection; text: string }>, remove: readonly string[]): string {
	let current = text(path) ?? RULES_HEADER;
	const drop = new Set(remove.map((id) => id.trim().toUpperCase()));
	if (drop.size) current = current.split("\n").filter((line) => !drop.has(/^- \*\*([PT]-\d+)\*\*/.exec(line)?.[1] ?? "")).join("\n");
	for (const { section, text: raw } of add) {
		const rule = raw.replace(/\s+/g, " ").trim();
		if (!rule || current.includes(` ${rule}\n`)) continue;
		const { title, prefix } = SECTIONS[section];
		const last = [...current.matchAll(new RegExp(`\\*\\*${prefix}-(\\d+)\\*\\*`, "g"))].reduce((max, m) => Math.max(max, Number(m[1])), 0);
		const line = `- **${prefix}-${String(last + 1).padStart(2, "0")}** ${rule}`;
		if (!current.includes(title)) current = `${current.trimEnd()}\n\n${title}\n`;
		const start = current.indexOf(title) + title.length;
		const next = current.indexOf("\n## ", start);
		const end = next === -1 ? current.length : next;
		current = `${current.slice(0, end).trimEnd()}\n${line}\n${next === -1 ? "" : current.slice(end)}`;
	}
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.tmp.${process.pid}`;
	writeFileSync(tmp, current.endsWith("\n") ? current : `${current}\n`, "utf8");
	renameSync(tmp, path);
	return current;
}

/** Documento del progetto nella radice o in docs/, senza badare alle maiuscole. */
export function projectDoc(root: string, name: string): string | null {
	for (const dir of ["", "docs"]) {
		let names: string[];
		try {
			names = readdirSync(join(root, dir));
		} catch {
			continue;
		}
		const found = names.find((n) => n.toLowerCase() === name.toLowerCase());
		if (found) return dir ? `${dir}/${found}` : found;
	}
	return null;
}

function describeDoc(root: string, rel: string): string {
	const body = text(join(root, rel)) ?? "";
	if (Buffer.byteLength(body, "utf8") <= INLINE_BYTES) return `### ${rel}\n${body.trim()}`;
	const headings = body
		.split("\n")
		.map((line, index) => ({ line, number: index + 1 }))
		.filter(({ line }) => /^#{1,3} /.test(line));
	const shown = headings.slice(0, MAX_HEADINGS).map(({ line, number }) => `${number}: ${line}`);
	return `### ${rel} (long: read the sections you need by line, the ones on this screen first)\n${shown.join("\n")}${headings.length > shown.length ? `\n… ${headings.length - shown.length} more headings` : ""}`;
}

function listFiles(root: string): string[] {
	try {
		const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
		return out.toString("utf8").split("\0").filter(Boolean).slice(0, MAX_FILES);
	} catch {
		// Senza Git basta guardare in superficie.
		const files: string[] = [];
		const visit = (dir: string, depth: number) => {
			let entries;
			try {
				entries = readdirSync(join(root, dir), { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of entries) {
				if (files.length >= 5_000 || entry.name.startsWith(".") || entry.name === "node_modules") continue;
				const rel = dir ? `${dir}/${entry.name}` : entry.name;
				if (entry.isDirectory()) {
					if (depth < 4) visit(rel, depth + 1);
				} else files.push(rel);
			}
		};
		visit("", 0);
		return files;
	}
}

const SKIP = /(^|\/)(node_modules|vendor|dist|build|target|out|coverage|test|tests|fixtures|proto|ricerca)\//i;
const UI_FILE = new Set([".svelte", ".vue", ".tsx", ".jsx", ".html", ".htm", ".astro", ".aspx", ".ascx", ".master", ".cshtml", ".razor", ".xaml", ".swift", ".storyboard", ".qml", ".blade.php"]);
const STYLE_NAME = /(^|\/)(tailwind\.config\.[a-z]+|components\.json|theme[^/]*\.(ts|js|json|css|scss)|[^/]*tokens?[^/]*\.(css|scss|json|ts)|colors?\.xml|styles?\.xml|themes?\.xml|[^/]*(Colors?|Theme)\.(swift|kt)|App\.xaml)$/i;

export interface ProjectStyle {
	/** File da cui si legge l'aspetto reale. */
	sources: string[];
	hasUi: boolean;
	platform: "apple" | "android" | "web";
}

export function projectStyle(root: string): ProjectStyle {
	const files = listFiles(root).filter((file) => !SKIP.test(file));
	const named = files.filter((file) => STYLE_NAME.test(file));
	const sheets = files
		.filter((file) => /\.(css|scss|less)$/i.test(file) && !named.includes(file))
		.slice(0, 60)
		.map((file) => ({ file, body: text(join(root, file)) ?? "" }))
		.filter(({ body }) => /:root|@theme|\$[a-z-]+\s*:/.test(body) || body.length > 1_500)
		.sort((a, b) => b.body.length - a.body.length)
		.map(({ file }) => file);
	const screens = files.filter((file) => UI_FILE.has(extname(file).toLowerCase()));
	const apple = files.some((file) => /\.xcodeproj\/|(^|\/)Package\.swift$/.test(file)) && files.some((file) => file.endsWith(".swift"));
	const android = files.some((file) => /AndroidManifest\.xml$/.test(file));
	return { sources: [...named, ...sheets].slice(0, MAX_SOURCES), hasUi: named.length + sheets.length + screens.length > 0, platform: apple ? "apple" : android ? "android" : "web" };
}

const BASE = `## Working with the user
Studio Design is where you and the user talk by showing, from the first sketch: not where you deliver finished work.
- First boards at once. Read what the request touches, then publish; no complete version elsewhere, no polishing in private.
- Variants to choose from: rough and comparable, the same data, only what tells them apart. Then stop and ask which one. Interaction, extra states, phone and dark theme come after, only on the chosen one. If the choice is about a movement, make just that piece interactive.
- App code waits for the choice. If one message asks for both boards and code, publish the boards first; before a wide code change say how many files it touches and wait for a yes, even when the request sounds like an order.
- Explicit approval in chat or an instruction to implement the design just shown (e.g. "ok perfetto implementa") is the go-ahead. Call write_spec with that exact version and chatApproval quoting the user, even for an existing unconfirmed spec. Never ask for a second approval or a click in Studio. Praise, examples, requests for changes and ambiguous choices are not consent. Read get_spec, implement and close with check_spec.
- Everything about a board happens here: try_board clicks, types, presses keys, scrolls, drags, measures and takes images, also halfway through an animation. Your browser is only for the real app and for websites; opening a board there is blocked.

## Always
- Start from the real interface. When the request touches an existing screen, first list from its sources every control, state and hint it has; the design keeps them all, or you pass the ones you remove in \`dropped\`.
- Realistic data in the language of the interface, real characters (à, €), never lorem ipsum.
- Show the states that matter: empty, loading, error, long text, disabled, focus.
- No decorative gradients, glassmorphism, emoji as icons, colored side borders or generic pill buttons unless the project or the user asks for them.
- Look at your render (get_screenshot, or the images publish_boards returns) and compare it with these rules and the request before presenting it. When a behavior matters, try it with try_board.

## Boards
- One request = one version, with a short \`title\` in the user's language (2-6 words saying what changed). Fix small things with write_html in the same turn.
- Still boards are laid out with flexbox: no margin, grid, inline or table.
- In each board of publish_boards write name, width and height before html: the user sees the board take its place while you are still writing it.
- Same name = same board: reuse names across versions. Variants are boards of the same version with the same \`group\`, names "A · …", "B · …" and a \`note\` saying why each exists. Light and dark of the same screen share a group too.
- Decide what each board needs. Still board: exploring look and layout, inventories of elements, states, light/dark. Interactive board: the user has to judge a behavior (typing, opening, dragging, animating) or compare options live. If the user said which, do that.
- Options the user can switch in an interactive board must be declared in \`options\`. In the page put data-option="ID" on the control (native checkbox, radio, select, or a button; add data-value="x" on each button of a choice) and Studio wires it; or draw your own and use window.studioOptions: get(id), set(id, value), onChange((id, value, all) => …). Re-render from onChange. Don't add a second click handler that toggles the same option.
- The user sends feedback from the board with the full state of the options. An option that is on is only what they were looking at, not approval: their written feedback decides.
- To check a state or try an idea without touching the design, use get_screenshot with \`options\` or \`html\`: nothing is saved.

## Building fast
- Existing Svelte 5 or React UI: prefer the real component instead of rewriting HTML. Example board: {"name":"A","width":320,"height":120,"component":{"path":"src/Card.svelte","props":{"active":true},"styles":["src/app.css"]}}. Use project-relative paths; include the project's token CSS. For inline code use component.code with framework "svelte" or "react" (TSX). Mounted in #root; interactive automatically.
- Variants: reuse the path, change props or add edits:[{find,replace}] (unique literal, optional path for a dependency). Use files:[{path,code}] for virtual children, explicit service fixtures or a wrapper providing context. No project writes, servers, build plugins or package installs. Missing imports fail publication: supply a local substitute and disclose simulations. get_tree_summary returns the recipe; restore reuses the frozen page.
- Other new boards: write their html directly in publish_boards, so the user sees them being built. HTML prepared in a file or generated by a script stays invisible until the end.
- Variants of one screen: put the css, data and js they have in common in \`shared\`; each board then holds only its difference.
- Small board or touch-up: one publish_boards call with every board it changes. Never split a touch-up into parts.
- Several boards: publish \`shared\` (the css/js they have in common) with the first board, then one subagent per board. \`shared\` replaces the css or js you pass and goes into interactive boards before their own <head>; a board opts out with \`shared: false\`. Shared js runs in <head>: wait for DOMContentLoaded to touch the page.
- One large interactive board, new or mostly redone: publish its skeleton with \`<!--part:ID Label--><!--/part:ID-->\` markers (ids a-z, 0-9, "-"; not nested), each inside an element that already has the part's final size; then write_part one part at a time, or one subagent per part. Each part wraps its own <script> in a function and puts on window only what onclick attributes need.
- A part styles only what is inside it, never the element that holds it, html or body, and reuses no id of the skeleton. Whatever the warnings say, the main agent always looks at the final image before giving the title. Close every tag you open.
- Subagents get fileId, board and part ids, write only those and never create designs. The main agent then looks at the final render (get_screenshot) and gives the title (publish_boards with just fileId and title).
- Touching up a large interactive board: get_tree_summary (with \`part\` for one part) gives htmlPath; make small edits to that file and publish it back with htmlPath, without resending the HTML.
- htmlPath reads a file of the project, local:// or the temp folder: edit the file and publish it again instead of resending the HTML.
- Put visible content in real HTML and behaviour in scripts, when it costs nothing extra.`;

const FALLBACK_WEB = `## No style found in this project: Studio's starting point
Tell the user in one sentence that you found no style and started from a neutral base. It is temporary: once a design is approved, that becomes the project's identity.
Look (after shadcn/ui, MIT):
- Neutral tokens, light and dark: --background oklch(1 0 0) / oklch(0.145 0 0); --foreground oklch(0.145 0 0) / oklch(0.985 0 0); --card oklch(1 0 0) / oklch(0.205 0 0); --primary oklch(0.205 0 0) / oklch(0.922 0 0); --primary-foreground oklch(0.985 0 0) / oklch(0.205 0 0); --muted oklch(0.97 0 0) / oklch(0.269 0 0); --muted-foreground oklch(0.556 0 0) / oklch(0.708 0 0); --border oklch(0.922 0 0) / oklch(1 0 0 / 10%); --destructive oklch(0.577 0.245 27.325) / oklch(0.704 0.191 22.216); --radius 10px.
- System sans-serif, 14px controls and body, 4px spacing grid, 36px controls, 1px borders, one primary action per view.
Quality (after Vercel's Web Interface Guidelines, MIT):
- Visible focus, labels on every field, errors next to the field with the way out, destructive actions confirmed or undoable, specific button labels, tabular numbers in columns, long text that truncates or wraps, reduced motion respected.
Character, only for sites, landing pages, brands or when the user wants something original (after Anthropic's frontend-design skill, Apache 2.0):
- Take palette, type and imagery from the subject itself; one deliberate idea carried through; type with personality; motion only where it draws attention. The neutral look above does not apply there.`;

const FALLBACK_NATIVE = {
	apple: "Follow Apple's Human Interface Guidelines: system font and Dynamic Type, system colors in light and dark, standard navigation, lists, sheets and controls at their native sizes, 44pt targets.",
	android: "Follow Material 3: Roboto, tonal color roles in light and dark, standard app bars, navigation, lists and buttons, 48dp targets."
} as const;

/** La guida per questo progetto. `root`: cartella di lavoro; `mainRoot`: progetto principale. */
export function buildGuide(root: string, mainRoot: string): string {
	const rulesFile = rulesPath(root, mainRoot);
	const rules = readRules(rulesFile);
	const design = projectDoc(root, "DESIGN.md");
	const product = projectDoc(root, "PRODUCT.md");
	const style = projectStyle(root);
	const parts = ["# Design guide for this project", "Priority: 1) what the user asks and their preferences; 2) DESIGN.md and PRODUCT.md; 3) the project's real style; 4) Studio's base. Leave the project's style only when the user asks for it, and say where you did."];
	if (rules?.trim()) parts.push(`## User preferences and translation rules (${rulesFile})\n${rules.replace(RULES_HEADER, "").trim()}`);
	const docs = [design, product].filter((doc): doc is string => doc !== null);
	if (docs.length) {
		parts.push(`## Project documents: follow them\nIf the code differs from DESIGN.md, DESIGN.md wins: tell the user about the difference. A later section that says it prevails, prevails.\n${docs.map((doc) => describeDoc(root, doc)).join("\n\n")}`);
	}
	if (style.hasUi) {
		parts.push(
			`## Real style of the project\n${design ? "For what DESIGN.md does not cover, match" : "There is no DESIGN.md: match"} the existing interface exactly: tokens, fonts, sizes, components, icons. Read these first${style.sources.length ? `:\n${style.sources.map((file) => `- ${file}`).join("\n")}` : ", starting from the screen closest to the request."}`
		);
	} else if (!design) {
		parts.push(style.platform === "web" ? FALLBACK_WEB : `## No style found in this project: Studio's starting point\nTell the user you found no style and started from the platform's conventions. ${FALLBACK_NATIVE[style.platform]}`);
	}
	parts.push(BASE);
	if (!rules?.includes(SECTIONS.translation.title)) {
		parts.push("## Translation rules: missing\nWith the first design of this project, write them with design_rules (section \"translation\"): how prototype elements and tokens become this app's components, styles and states, taken from the sources. Ask the user only what the sources don't settle, once.");
	}
	parts.push("When the user states a lasting taste (\"filled chips, not underlined links\"), propose saving it as a preference and call design_rules once they agree.");
	return parts.join("\n\n");
}

/** Cosa proporre all'utente dopo un'approvazione (SD-023). */
export function documentAdvice(root: string, mainRoot: string): string {
	const design = projectDoc(root, "DESIGN.md");
	const product = projectDoc(root, "PRODUCT.md");
	const old = [join(root, ".omp", "preview.md"), join(mainRoot, ".omp", "preview.md")].find((path) => existsSync(path));
	return [
		"The approved design is now a reference. Compare it with the project's documents and offer the user, in one short question with separate choices, only the updates that apply. Wait for consent to change those documents, not to implement an already approved design:",
		`- ${design ? `update ${design}: name the sections that no longer match` : "create DESIGN.md from the approved design: tokens, type, components, states"}`,
		`- ${product ? `update ${product}, only if the design changes what the product is or how it presents itself` : "create PRODUCT.md, only if there is something to say about users and purpose"}`,
		...(old ? [`- remove ${old}: an old copy of the documents that Studio no longer uses. First look for lines the user added that are in no document, and offer to keep them as preferences`] : [])
	].join("\n");
}
