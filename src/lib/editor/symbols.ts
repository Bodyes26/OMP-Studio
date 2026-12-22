/**
 * Dichiarazioni riconosciute riga per riga: niente parser, niente LSP. Vale
 * come aiuto alla lettura, non come analisi semantica del linguaggio.
 */

const SCRIPT_NAMES = [
	String.raw`(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)`,
	String.raw`(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)`,
	String.raw`(?:export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)`,
	String.raw`(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=`,
	String.raw`(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)`,
	String.raw`(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=`
];
const script = (indent: string) => SCRIPT_NAMES.map((source) => new RegExp(`^${indent}${source}`));
const SCRIPT = script('');
// Dentro `<script>` il primo livello e' rientrato di un passo.
const COMPONENT = script(String.raw`(?:\t| {2}| {4})?`);

const PYTHON = [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/, /^\s*class\s+([A-Za-z_]\w*)/];
const RUST = [
	/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/,
	/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|type|mod|const|static)\s+([A-Za-z_]\w*)/
];
const GO = [/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, /^\s*type\s+([A-Za-z_]\w*)/];
const TYPED = [
	/^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|open|data|enum|async|override|export)\s+)*(?:class|interface|enum|record|struct|object|fun|func)\s+([A-Za-z_]\w*)/,
	/^\s*(?:(?:public|private|protected|internal|static|final|abstract|virtual|async|override)\s+)+[\w<>[\],?.]+(?:\s*<[^>]*>)?\s+([A-Za-z_]\w*)\s*\(/
];
const C_LIKE = [/^\s*(?:class|struct|enum|namespace|union)\s+([A-Za-z_]\w*)/];
const RUBY = [/^\s*(?:def|class|module)\s+([A-Za-z_]\w*[!?=]?)/];
const PHP = [/^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*(?:function|class|interface|trait|enum)\s+([A-Za-z_]\w*)/];
const SHELL = [/^\s*(?:function\s+)?([A-Za-z_]\w*)\s*\(\s*\)/, /^\s*function\s+([A-Za-z_]\w*)/];
const LUA = [/^\s*(?:local\s+)?function\s+([A-Za-z_]\w*)/];
const ELIXIR = [/^\s*(?:def|defp|defmodule|defprotocol)\s+([A-Za-z_]\w*[!?]?)/];
const VISUAL_BASIC = [
	/^\s*(?:(?:Public|Private|Protected|Friend|Shared|Overrides|Overridable|Overloads|MustOverride|NotOverridable|MustInherit|NotInheritable|Partial|Async|ReadOnly|WriteOnly|Default)\s+)*(?:Sub|Function|Property|Class|Module|Structure|Interface|Enum)\s+([A-Za-z_]\w*)/i
];

const RULES: Record<string, readonly RegExp[]> = {
	ts: SCRIPT, tsx: SCRIPT, js: SCRIPT, jsx: SCRIPT, mjs: SCRIPT, cjs: SCRIPT, mts: SCRIPT, cts: SCRIPT,
	svelte: COMPONENT, vue: COMPONENT, astro: COMPONENT,
	py: PYTHON, rs: RUST, go: GO,
	java: TYPED, kt: TYPED, kts: TYPED, cs: TYPED, swift: TYPED, scala: TYPED, dart: TYPED,
	c: C_LIKE, cc: C_LIKE, cpp: C_LIKE, h: C_LIKE, hpp: C_LIKE,
	rb: RUBY, php: PHP, sh: SHELL, bash: SHELL, lua: LUA, ex: ELIXIR, exs: ELIXIR, vb: VISUAL_BASIC
};

/** Regole del linguaggio; vuote se le dichiarazioni non si riconoscono. */
export function symbolRulesFor(path: string): readonly RegExp[] {
	const dot = path.lastIndexOf('.');
	return dot === -1 ? [] : (RULES[path.slice(dot + 1).toLowerCase()] ?? []);
}

/** Nome dichiarato in questa riga, se ce n'e' uno. */
export function declaredName(rules: readonly RegExp[], line: string): string | null {
	for (const rule of rules) {
		const name = rule.exec(line)?.[1];
		if (name) return name;
	}
	return null;
}
