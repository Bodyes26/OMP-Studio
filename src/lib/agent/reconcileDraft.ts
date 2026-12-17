import { parsePlainTextToSegments, segmentsToWireText, type ComposerSegment } from './composerDoc.ts';

// La revisione puo' riordinare le frasi. Si riusano soltanto i badge il cui
// testo e' rimasto integro, senza attribuire una foto diversa a un omonimo.
export function reconcileDraft(
	previous: readonly ComposerSegment[],
	next: string,
	isSkill?: (name: string) => boolean
): ComposerSegment[] {
	const labels = new Map<string, ComposerSegment[]>();
	for (const segment of previous) {
		if (segment.t === 'text' || segment.t === 'file' || segment.t === 'cmd') continue;
		const label = segmentsToWireText([segment], isSkill);
		if (!label) continue;
		const group = labels.get(label);
		if (group) group.push(segment);
		else labels.set(label, [segment]);
	}
	if (!labels.size) return parsePlainTextToSegments(next, isSkill);
	const matches: { start: number; end: number; segment: ComposerSegment }[] = [];
	for (const [label, group] of labels) {
		let from = 0;
		for (const segment of group) {
			const start = next.indexOf(label, from);
			if (start < 0) break;
			from = start + label.length;
			matches.push({ start, end: from, segment });
		}
	}
	matches.sort((a,b) => a.start-b.start || b.end-a.end);
	const result: ComposerSegment[] = [];
	let cursor = 0;
	for (const {start,end,segment} of matches) {
		if (start < cursor) continue;
		if (start > cursor) result.push(...parsePlainTextToSegments(next.slice(cursor,start),isSkill));
		result.push(segment);
		cursor = end;
	}
	if (cursor < next.length) result.push(...parsePlainTextToSegments(next.slice(cursor),isSkill));
	return result;
}
