<script lang="ts">
	// Editor foto in colonna: annotazione rapida, ritaglio, censura manuale
	// opaca e anteprima della copia definitiva (CMP-045..048).
	//
	// Non e' una modale: vive nella colonna editor e lascia il composer
	// utilizzabile. Le coordinate delle annotazioni sono normalizzate rispetto
	// all'immagine sorgente; il canvas di anteprima/salvataggio produce un PNG
	// nuovo, senza i pixel coperti ne' i metadati originali.

	import { onDestroy, tick, type Component } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import {
		IconAreaSelect,
		IconArrowUp,
		IconAt,
		IconCheck,
		IconCheckbox,
		IconClose,
		IconExternalLink,
		IconFileImage,
		IconLock,
		IconNote,
		IconPin,
		IconRadio,
		IconRename,
		IconTrash,
		IconUndo,
		IconViewPreview
	} from '#lib/icons.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { photoEditor, renderPhotoPreview } from '../photoEditor.svelte.ts';
	import {
		clampPointToRect,
		findSpokenPhotoReferences,
		formatPhotoMention,
		isBlackoutAnnotation,
		isNumberedAnnotation,
		moveAnnotation,
		normalizeDragRect,
		orderedLegend,
		photoMentionNumbersFor,
		wrapTextLines,
			type PhotoAnnotation,
		type PhotoTool
	} from '../photoEditorModel.ts';

	interface ToolDef {
		id: Exclude<PhotoTool, 'crop'> | 'crop';
		label: string;
		hint: string;
		icon: Component;
		rotate?: boolean;
	}

	let svgEl = $state<SVGSVGElement | null>(null);
	let textEl = $state<HTMLTextAreaElement | null>(null);
	let editorEl = $state<HTMLDivElement | null>(null);
	let selectedId = $state<string | null>(null);
	let hoveredId = $state<string | null>(null);
	let editingTextId = $state<string | null>(null);
	let draft = $state<{ tool: PhotoTool; start: { x: number; y: number }; end: { x: number; y: number } } | null>(
		null
	);
	let previewUrl = $state<string | null>(null);
	let previewBusy = $state(false);
	let previewError = $state(false);
	let savedNotice = $state(false);
	let designBusy = $state(false);

	const tools: ToolDef[] = $derived([
		{ id: 'point', label: m.photo_tool_point(), hint: m.photo_hint_point(), icon: IconPin },
		{ id: 'rect', label: m.photo_tool_rect(), hint: m.photo_hint_rect(), icon: IconCheckbox },
		{ id: 'ellipse', label: m.photo_tool_ellipse(), hint: m.photo_hint_ellipse(), icon: IconRadio },
		{
			id: 'arrow',
			label: m.photo_tool_arrow(),
			hint: m.photo_hint_arrow(),
			icon: IconArrowUp,
			rotate: true
		},
		{ id: 'label', label: m.photo_tool_label(), hint: m.photo_hint_label(), icon: IconRename },
		{ id: 'note', label: m.photo_tool_note(), hint: m.photo_hint_note(), icon: IconNote },
		{ id: 'blackout', label: m.photo_tool_blackout(), hint: m.photo_hint_blackout(), icon: IconLock },
		{ id: 'crop', label: m.photo_tool_crop(), hint: m.photo_hint_crop(), icon: IconAreaSelect }
	]);

	const session = $derived(photoEditor.session);
	const legendItems = $derived(session ? orderedLegend(session.annotations) : []);
	const drawItems = $derived(
		session
			? [
					...session.annotations.filter(isBlackoutAnnotation),
					...session.annotations.filter((a) => !isBlackoutAnnotation(a))
				]
			: []
	);
	const stageGeometry = $derived.by(() => {
		if (!session) return null;
		const vbX = session.crop.x * session.width;
		const vbY = session.crop.y * session.height;
		const vbW = Math.max(1, session.crop.width * session.width);
		const vbH = Math.max(1, session.crop.height * session.height);
		const unit = Math.min(vbW, vbH);
		return { vbX, vbY, vbW, vbH, unit, viewBox: `${vbX} ${vbY} ${vbW} ${vbH}` };
	});
	const selected = $derived(legendItems.find((a) => a.id === selectedId) ?? null);
	const canUndo = $derived((session?.history.length ?? 0) > 0);
	const referencedNumbers = $derived.by(() => {
		if (!session) return new Set<number>();
		const numbers = new Set(photoMentionNumbersFor(photoEditor.composerText, session.attachment.name));
		// Anche il dettato in chiaro («punto 1», «area 2») segnala il richiamo in legenda.
		for (const ref of findSpokenPhotoReferences(photoEditor.composerText)) numbers.add(ref.n);
		return numbers;
	});
	const legendViews = $derived(
		legendItems.map((a) => {
			const numbered = isNumberedAnnotation(a);
			const kindLabel = annotationKindLabel(a);
			const display = annotationDisplayText(a);
			const label = numbered ? `${kindLabel} ${a.n}` : display ? `${kindLabel}: ${display}` : kindLabel;
			return {
				annotation: a,
				id: a.id,
				numbered,
				n: numbered ? a.n : null,
				kindLabel,
				display,
				label,
				referenced: numbered && referencedNumbers.has(a.n),
				selected: selectedId === a.id
			};
		})
	);
	const selectedView = $derived(legendViews.find((v) => v.id === selectedId) ?? null);
	const selectedNumber = $derived(selectedView?.n ?? null);

	const croppedSize = $derived.by(() => {
		if (!session) return { width: 0, height: 0 };
		return {
			width: Math.max(1, Math.round(session.crop.width * session.width)),
			height: Math.max(1, Math.round(session.crop.height * session.height))
		};
	});
	const shapeViews = $derived.by(() => {
		if (!session || !stageGeometry) return [];
		const W = session.width;
		const H = session.height;
		const unit = stageGeometry.unit;
		return drawItems.map((a) => {
			const base = {
				id: a.id,
				selected: selectedId === a.id,
				hovered: hoveredId === a.id,
				highlighted: isNumberedAnnotation(a) && photoEditor.highlighted === a.n
			};
			switch (a.kind) {
				case 'point': {
					const cx = a.x * W;
					const cy = a.y * H;
					const r = Math.max(7, unit * 0.022);
					return {
						...base,
						kind: 'point' as const,
						n: a.n,
						cx,
						cy,
						r,
						ringStroke: Math.max(1.5, r * 0.12),
						discStroke: Math.max(1.5, r * 0.2)
					};
				}
				case 'rect': {
					const x = a.x * W;
					const y = a.y * H;
					return {
						...base,
						kind: 'rect' as const,
						x,
						y,
						w: a.width * W,
						h: a.height * H,
						stroke: Math.max(1.5, unit * 0.005)
					};
				}
				case 'ellipse': {
					const x = a.x * W;
					const y = a.y * H;
					const w = a.width * W;
					const h = a.height * H;
					return {
						...base,
						kind: 'ellipse' as const,
						x,
						y,
						w,
						h,
						cx: x + w / 2,
						cy: y + h / 2,
						rx: Math.max(0.5, w / 2),
						ry: Math.max(0.5, h / 2),
						stroke: Math.max(1.5, unit * 0.005)
					};
				}
				case 'arrow': {
					const x1 = a.x1 * W;
					const y1 = a.y1 * H;
					const x2 = a.x2 * W;
					const y2 = a.y2 * H;
					return {
						...base,
						kind: 'arrow' as const,
						x1,
						y1,
						x2,
						y2,
						stroke: Math.max(2, unit * 0.006),
						hitStroke: Math.max(18, unit * 0.06),
						head: arrowHeadD(x1, y1, x2, y2, unit)
					};
				}
				case 'blackout': {
					const x = a.x * W;
					const y = a.y * H;
					return {
						...base,
						kind: 'blackout' as const,
						x,
						y,
						w: a.width * W,
						h: a.height * H,
						stroke: Math.max(2, unit * 0.005)
					};
				}
				case 'label':
				case 'note': {
					const x = a.x * W;
					const y = a.y * H;
					const card = svgCard(annotationDisplayText(a), a.kind === 'label' ? 26 : 36, unit);
					return {
						...base,
						kind: a.kind,
						x,
						y,
						card,
						cardStroke: card ? Math.max(1.5, card.fontSize * 0.12) : 0
					};
				}
			}
		});
	});

	const draftView = $derived.by(() => {
		if (!draft || !session || !stageGeometry) return null;
		const W = session.width;
		const H = session.height;
		const x1 = draft.start.x * W;
		const y1 = draft.start.y * H;
		const x2 = draft.end.x * W;
		const y2 = draft.end.y * H;
		const stroke = Math.max(2, stageGeometry.unit * 0.005);
		if (draft.tool === 'arrow') {
			return {
				kind: 'arrow' as const,
				x1,
				y1,
				x2,
				y2,
				stroke,
				head: arrowHeadD(x1, y1, x2, y2, stageGeometry.unit)
			};
		}
		if (
			draft.tool === 'rect' ||
			draft.tool === 'ellipse' ||
			draft.tool === 'blackout' ||
			draft.tool === 'crop'
		) {
			return {
				kind: draft.tool,
				x: Math.min(x1, x2),
				y: Math.min(y1, y2),
				w: Math.abs(x2 - x1),
				h: Math.abs(y2 - y1),
				stroke
			};
		}
		return null;
	});

	const hintText = $derived.by(() => {
		if (photoEditor.preview) return m.photo_editor_preview_hint();
		const tool = tools.find((t) => t.id === photoEditor.tool);
		return tool?.hint ?? '';
	});
	const errorText = $derived.by(() => {
		switch (photoEditor.error) {
			case 'unreadable':
				return m.photo_editor_error_unreadable();
			case 'unsupported':
				return m.photo_editor_error_unsupported();
			case 'canvas':
				return m.photo_editor_error_canvas();
			case 'save':
				return m.photo_editor_error_save();
			case 'cancel':
				return '';
			default:
				return '';
		}
	});

	type Gesture =
		| {
				type: 'shape';
				id: string;
				original: PhotoAnnotation;
				start: { x: number; y: number };
				startClient: { x: number; y: number };
				moved: boolean;
		  }
		| {
				type: 'draw';
				tool: PhotoTool;
				start: { x: number; y: number };
		  };

	let gesture: Gesture | null = null;
	let lastClick: { id: string; at: number } | null = null;
	let textHistoryArmed = false;
	let previewToken = 0;
	let savedTimer: ReturnType<typeof setTimeout> | undefined;

	$effect(() => {
		if (!session) {
			selectedId = null;
			editingTextId = null;
			hoveredId = null;
			return;
		}
		if (selectedId && !session.annotations.some((a) => a.id === selectedId)) {
			selectedId = null;
			editingTextId = null;
			photoEditor.highlight(null);
		}
	});

	$effect(() => {
		const id = editingTextId;
		if (!id) return;
		void tick().then(() => {
			if (editingTextId === id) textEl?.focus();
		});
	});

	$effect(() => {
		const text = photoEditor.lastMention;
		if (!text) return;
		const timer = setTimeout(() => {
			if (photoEditor.lastMention === text) photoEditor.lastMention = null;
		}, 2800);
		return () => clearTimeout(timer);
	});

	// All'apertura il region prende il fuoco: Delete e Ctrl/Cmd+Z devono valere
	// subito, anche se l'editor e' stato aperto dal badge nel composer.
	$effect(() => {
		if (!photoEditor.active) return;
		const el = editorEl;
		if (!el) return;
		void tick().then(() => {
			if (photoEditor.active && editorEl && !editorEl.contains(document.activeElement)) {
				editorEl.focus({ preventScroll: true });
			}
		});
	});

	// Anteprima della copia definitiva: si rigenera solo quando cambia qualcosa.
	$effect(() => {
		if (!photoEditor.active || !photoEditor.preview || !session || photoEditor.status !== 'ready') {
			previewUrl = null;
			previewBusy = false;
			previewError = false;
			return;
		}
		void photoEditor.revision;
		const token = ++previewToken;
		previewBusy = true;
		previewError = false;
		void (async () => {
			try {
				const rendered = await renderPreviewFlat();
				if (token !== previewToken) return;
				previewUrl = rendered?.dataUrl ?? null;
				previewBusy = false;
				previewError = !rendered;
			} catch {
				if (token !== previewToken) return;
				previewBusy = false;
				previewError = true;
			}
		})();
		return () => {
			previewToken += 1;
		};
	});

	onDestroy(() => {
		previewToken += 1;
		if (savedTimer) clearTimeout(savedTimer);
	});

	function renderPreviewFlat() {
		return renderPhotoPreview();
	}

	function chooseTool(tool: PhotoTool): void {
		if (!session || photoEditor.preview || photoEditor.saving) return;
		draft = null;
		gesture = null;
		savedNotice = false;
		photoEditor.setTool(tool);
	}

	function selectAnnotation(id: string | null): void {
		selectedId = id;
		if (id) {
			const a = session?.annotations.find((x) => x.id === id) ?? null;
			photoEditor.highlight(a && isNumberedAnnotation(a) ? a.n : null);
		} else {
			editingTextId = null;
			photoEditor.highlight(null);
		}
	}

	function hoverAnnotation(id: string | null): void {
		hoveredId = id;
		if (id) {
			const a = session?.annotations.find((x) => x.id === id) ?? null;
			if (a && isNumberedAnnotation(a)) photoEditor.highlight(a.n);
		} else if (selected && isNumberedAnnotation(selected)) {
			photoEditor.highlight(selected.n);
		} else {
			photoEditor.highlight(null);
		}
	}

	function deleteAnnotation(id: string): void {
		if (photoEditor.saving) return;
		if (photoEditor.removeAnnotation(id)) {
			if (selectedId === id) {
				selectedId = null;
				editingTextId = null;
			}
			if (hoveredId === id) hoveredId = null;
			savedNotice = false;
		}
	}

	function undo(): void {
		if (!photoEditor.undo()) return;
		draft = null;
		gesture = null;
		savedNotice = false;
	}

	function insertMention(a: PhotoAnnotation): void {
		if (!isNumberedAnnotation(a)) return;
		selectAnnotation(a.id);
		photoEditor.mentionAnnotation(a.id);
	}

	function annotationKindLabel(a: PhotoAnnotation): string {
		switch (a.kind) {
			case 'point':
				return m.photo_kind_point();
			case 'rect':
				return m.photo_kind_rect();
			case 'ellipse':
				return m.photo_kind_ellipse();
			case 'arrow':
				return m.photo_kind_arrow();
			case 'label':
				return m.photo_kind_label();
			case 'note':
				return m.photo_kind_note();
			case 'blackout':
				return m.photo_kind_blackout();
		}
	}

	function annotationDisplayText(a: PhotoAnnotation): string {
		if (a.kind === 'blackout') return '';
		const text = a.text.trim();
		if (text) return text;
		if (a.kind === 'label') return m.photo_tool_label();
		if (a.kind === 'note') return m.photo_tool_note();
		return '';
	}

	function annotationLabel(a: PhotoAnnotation): string {
		const kind = annotationKindLabel(a);
		if (isNumberedAnnotation(a)) return `${kind} ${a.n}`;
		const text = a.kind === 'blackout' ? '' : a.text.trim();
		return text ? `${kind}: ${text}` : kind;
	}

	function textPlaceholder(a: PhotoAnnotation): string {
		if (isNumberedAnnotation(a) && a.kind === 'point') {
			return m.photo_note_placeholder_point({ n: String(a.n) });
		}
		if (isNumberedAnnotation(a)) return m.photo_note_placeholder_area({ n: String(a.n) });
		if (a.kind === 'arrow') return m.photo_note_placeholder_arrow();
		if (a.kind === 'label') return m.photo_note_placeholder_label();
		return m.photo_note_placeholder_note();
	}

	function svgCard(text: string, maxChars: number, unit: number) {
		const lines = wrapTextLines(text.trim(), maxChars);
		if (lines.length === 0) return null;
		const fontSize = Math.max(11, unit * 0.02);
		const pad = fontSize * 0.5;
		const lineHeight = fontSize * 1.35;
		const longest = lines.reduce((max, line) => Math.max(max, line.length), 1);
		const width = longest * fontSize * 0.56 + pad * 2;
		const height = lines.length * lineHeight + pad * 2;
		return { lines, fontSize, pad, lineHeight, width, height };
	}

	function arrowHeadD(x1: number, y1: number, x2: number, y2: number, unit: number): string {
		const head = Math.max(10, unit * 0.032);
		const angle = Math.atan2(y2 - y1, x2 - x1);
		const ax = x2 - head * Math.cos(angle - 0.5);
		const ay = y2 - head * Math.sin(angle - 0.5);
		const bx = x2 - head * Math.cos(angle + 0.5);
		const by = y2 - head * Math.sin(angle + 0.5);
		return `M ${x2} ${y2} L ${ax} ${ay} M ${x2} ${y2} L ${bx} ${by}`;
	}

	function eventToNorm(event: PointerEvent): { x: number; y: number } | null {
		const s = session;
		const svg = svgEl;
		if (!s || !svg) return null;
		const ctm = svg.getScreenCTM();
		if (!ctm) return null;
		const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
		const x = pt.x / s.width;
		const y = pt.y / s.height;
		return clampPointToRect(x, y, s.crop);
	}

	function handlePointerDown(event: PointerEvent): void {
		if (
			event.button !== 0 ||
			!session ||
			photoEditor.preview ||
			photoEditor.saving ||
			photoEditor.status !== 'ready'
		)
			return;
		// Il disegno parte con preventDefault: portiamo qui il fuoco sul region,
		// altrimenti cliccare la foto lo lascerebbe su body e i tasti non arrivano.
		editorEl?.focus({ preventScroll: true });
		const point = eventToNorm(event);
		if (!point) return;
		savedNotice = false;
		const target = event.target as Element | null;
		const shapeEl = target?.closest?.('[data-annotation-id]') as Element | null;
		svgEl?.setPointerCapture(event.pointerId);
		if (shapeEl) {
			const id = shapeEl.getAttribute('data-annotation-id');
			const annotation = id ? session.annotations.find((a) => a.id === id) : null;
			if (!annotation || !id) return;
			event.preventDefault();
			selectAnnotation(id);
			gesture = {
				type: 'shape',
				id,
				original: annotation,
				start: point,
				startClient: { x: event.clientX, y: event.clientY },
				moved: false
			};
			return;
		}
		event.preventDefault();
		gesture = { type: 'draw', tool: photoEditor.tool, start: point };
		draft = { tool: photoEditor.tool, start: point, end: point };
	}

	function handlePointerMove(event: PointerEvent): void {
		if (!gesture || !session) return;
		const point = eventToNorm(event);
		if (!point) return;
		if (gesture.type === 'shape') {
			const distance = Math.hypot(
				event.clientX - gesture.startClient.x,
				event.clientY - gesture.startClient.y
			);
			if (!gesture.moved && distance < 3) return;
			if (!gesture.moved) {
				gesture.moved = true;
				lastClick = null;
				photoEditor.pushHistory();
			}
			const dx = point.x - gesture.start.x;
			const dy = point.y - gesture.start.y;
			photoEditor.replaceAnnotation(
				gesture.id,
				moveAnnotation(gesture.original, dx, dy, session.crop)
			);
			return;
		}
		draft = { tool: gesture.tool, start: gesture.start, end: point };
	}

	function handlePointerUp(event: PointerEvent): void {
		if (!gesture || !session) return;
		const current = gesture;
		gesture = null;
		try {
			svgEl?.releasePointerCapture?.(event.pointerId);
		} catch {
			// La cattura puo' essere gia' stata rilasciata dal sistema.
		}
		const point = eventToNorm(event) ?? current.start;
		if (current.type === 'shape') {
			if (!current.moved) handleShapeActivate(current.id);
			draft = null;
			return;
		}
		const tool = current.tool;
		draft = null;
		if (tool === 'crop') {
			const rect = normalizeDragRect(current.start.x, current.start.y, point.x, point.y);
			if (photoEditor.applyCrop(rect)) {
				lastClick = null;
				editingTextId = null;
			}
			return;
		}
		if (tool === 'point') {
			const now = performance.now();
			if (lastClick && now - lastClick.at < 500) {
				const previous = session.annotations.find((a) => a.id === lastClick?.id);
				if (previous && previous.kind === 'point' && Math.hypot(previous.x - point.x, previous.y - point.y) < 0.015) {
					lastClick = null;
					selectAnnotation(previous.id);
					photoEditor.mentionAnnotation(previous.id);
					return;
				}
			}
			const created = photoEditor.addAnnotation('point', point);
			if (created) {
				selectAnnotation(created.id);
				lastClick = { id: created.id, at: now };
			}
			return;
		}
		if (tool === 'label' || tool === 'note') {
			const created = photoEditor.addAnnotation(tool, point);
			if (created) {
				selectAnnotation(created.id);
				editingTextId = created.id;
				lastClick = null;
			}
			return;
		}
		const created = photoEditor.addAnnotation(tool, current.start, point);
		if (created) {
			selectAnnotation(created.id);
			lastClick = null;
		}
	}

	function handlePointerCancel(): void {
		gesture = null;
		draft = null;
	}

	function handleShapeActivate(id: string): void {
		if (!session) return;
		const annotation = session.annotations.find((a) => a.id === id);
		if (!annotation) return;
		selectAnnotation(id);
		const now = performance.now();
		if (isNumberedAnnotation(annotation) && lastClick?.id === id && now - lastClick.at < 500) {
			lastClick = null;
			// Il fuoco resta al composer: dopo il richiamo l'utente puo' commentare li'.
			photoEditor.mentionAnnotation(id);
			return;
		}
		lastClick = { id, at: now };
		if (annotation.kind === 'label' || annotation.kind === 'note') editingTextId = id;
	}

	function handleTextFocus(): void {
		textHistoryArmed = true;
	}

	function handleTextInput(event: Event): void {
		if (!selected || selected.kind === 'blackout') return;
		if (textHistoryArmed) {
			photoEditor.pushHistory();
			textHistoryArmed = false;
		}
		savedNotice = false;
		photoEditor.updateAnnotationText(selected.id, event.currentTarget instanceof HTMLTextAreaElement ? event.currentTarget.value : '');
	}

	// Cliccare foto o sfondo sposta il fuoco sul region: i tasti non si perdono
	// su body; i controlli veri (pulsanti, campi) restano loro il fuoco.
	function handleRegionClick(event: MouseEvent): void {
		if (!editorEl || editorEl.contains(document.activeElement)) return;
		const target = event.target as Element | null;
		if (target?.closest('button, input, textarea, select, a, summary, [contenteditable="true"]')) return;
		editorEl.focus({ preventScroll: true });
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (!session || photoEditor.saving) return;
		const target = event.target as HTMLElement | null;
		const typing =
			!!target &&
			(target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) {
			if (typing) return;
			event.preventDefault();
			undo();
			return;
		}
		if (event.key === 'Escape') {
			if (photoEditor.preview) {
				photoEditor.setPreview(false);
				return;
			}
			if (draft || gesture) {
				gesture = null;
				draft = null;
				return;
			}
			if (selectedId) {
				selectAnnotation(null);
				editingTextId = null;
			}
			return;
		}
		if (typing) return;
		if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
			event.preventDefault();
			deleteAnnotation(selectedId);
		}
	}

	async function apply(): Promise<void> {
		if (!session || photoEditor.saving) return;
		savedNotice = false;
		const updated = await photoEditor.save();
		if (!updated) return;
		savedNotice = true;
		if (savedTimer) clearTimeout(savedTimer);
		savedTimer = setTimeout(() => {
			savedNotice = false;
		}, 2800);
	}

	async function openDesign(): Promise<void> {
		if (!photoEditor.designAvailable || designBusy || photoEditor.saving) return;
		designBusy = true;
		try {
			await photoEditor.openInDesign();
		} finally {
			designBusy = false;
		}
	}
</script>

{#if photoEditor.active}
	<!-- Il region e' focalizzabile di proposito: Delete e Ctrl/Cmd+Z valgono appena si tocca la foto (D067). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		bind:this={editorEl}
		class="photo-editor"
		role="region"
		tabindex="0"
		aria-label={m.photo_editor_title()}
		onkeydown={handleKeydown}
		onclick={handleRegionClick}
	>
		<header class="pe-header">
			<span class="pe-title">
				<IconFileImage />
				<span class="pe-name" title={session?.attachment.name ?? m.photo_editor_title()}>
					{session?.attachment.name ?? m.photo_editor_title()}
				</span>
			</span>
			{#if session}
				<span class="pe-meta font-mono tabular-nums">
					{Math.round(croppedSize.width)}×{Math.round(croppedSize.height)}
				</span>
			{/if}
			<Tooltip text={m.photo_editor_close()} placement="top" offset={6}>
				<button
					type="button"
					class="composer-icon-btn"
					aria-label={m.photo_editor_close()}
					onclick={() => photoEditor.close()}
				>
					<IconClose />
				</button>
			</Tooltip>
		</header>

		{#if photoEditor.status === 'loading'}
			<div class="pe-state" role="status">
				<span class="pe-spinner" aria-hidden="true"></span>
				{m.photo_editor_loading()}
			</div>
		{:else if photoEditor.status === 'error'}
			<div class="pe-state pe-state-error" role="alert">
				<span>{errorText || m.photo_editor_error_unreadable()}</span>
				{#if photoEditor.status === 'error'}
					<button type="button" class="ui-button ui-button-secondary" onclick={() => photoEditor.close()}>
						{m.photo_editor_close()}
					</button>
				{/if}
			</div>
		{:else if session && stageGeometry}
			<div class="pe-toolbar" role="toolbar" aria-label={m.photo_tools_aria()}>
				{#each tools as tool (tool.id)}
					<Tooltip text={tool.label} placement="bottom" offset={6}>
						<button
							type="button"
							class="pe-tool"
							class:active={photoEditor.tool === tool.id}
							aria-pressed={photoEditor.tool === tool.id}
							aria-label={tool.label}
							disabled={photoEditor.preview || photoEditor.saving}
							onclick={() => chooseTool(tool.id)}
						>
							<span class="pe-tool-icon" class:rotate-arrow={tool.rotate}>
								<tool.icon />
							</span>
							<span class="pe-tool-label">{tool.label}</span>
						</button>
					</Tooltip>
				{/each}
				<span class="pe-toolbar-sep" aria-hidden="true"></span>
				<Tooltip text={m.photo_editor_undo()} placement="bottom" offset={6}>
					<button
						type="button"
						class="pe-tool"
						aria-label={m.photo_editor_undo()}
						disabled={!canUndo || photoEditor.preview || photoEditor.saving}
						onclick={undo}
					>
						<span class="pe-tool-icon"><IconUndo /></span>
						<span class="pe-tool-label">{m.photo_editor_undo()}</span>
					</button>
				</Tooltip>
			</div>

			<div class="pe-body">
				<div class="pe-stage-pane">
					<div class="pe-stage-wrap" class:is-preview={photoEditor.preview}>
						{#if photoEditor.preview}
							{#if previewUrl}
								<img
									class="pe-preview-img"
									src={previewUrl}
									alt={m.photo_stage_preview_alt({ name: session.attachment.name })}
								/>
							{/if}
							{#if previewBusy && !previewUrl}
								<span class="pe-preview-busy" role="status">{m.photo_editor_preview_busy()}</span>
							{/if}
							{#if previewError}
								<span class="pe-preview-error" role="alert">{m.photo_editor_error_canvas()}</span>
							{/if}
						{:else}
							<svg
								bind:this={svgEl}
								class="pe-svg"
								viewBox={stageGeometry.viewBox}
								preserveAspectRatio="xMidYMid meet"
								role="img"
								aria-label={m.photo_stage_aria({ name: session.attachment.name })}
								onpointerdown={handlePointerDown}
								onpointermove={handlePointerMove}
								onpointerup={handlePointerUp}
								onpointercancel={handlePointerCancel}
								ondblclick={(e) => e.preventDefault()}
							>
								<image
									href={session.sourceDataUrl}
									x="0"
									y="0"
									width={session.width}
									height={session.height}
									preserveAspectRatio="none"
								/>
								{#each shapeViews as shape (shape.id)}
									<g
										class="pe-ann"
										class:is-selected={shape.selected}
										class:is-hovered={shape.hovered}
										class:is-highlighted={shape.highlighted}
										data-annotation-id={shape.id}
									>
										{#if shape.kind === 'point'}
											<circle
												class="pe-hit pe-hit-shape"
												cx={shape.cx}
												cy={shape.cy}
												r={shape.r * 1.65}
											/>
											<circle
												class="pe-point-ring"
												cx={shape.cx}
												cy={shape.cy}
												r={shape.r * 1.38}
												stroke-width={shape.ringStroke}
											/>
											<circle
												class="pe-point-disc"
												cx={shape.cx}
												cy={shape.cy}
												r={shape.r}
												stroke-width={shape.discStroke}
											/>
											<text
												class="pe-point-num"
												x={shape.cx}
												y={shape.cy + shape.r * 0.04}
												font-size={shape.r * 1.08}
												text-anchor="middle"
												dominant-baseline="central">{shape.n}</text
											>
										{:else if shape.kind === 'rect'}
											<rect
												class="pe-hit pe-hit-shape"
												x={shape.x}
												y={shape.y}
												width={shape.w}
												height={shape.h}
											/>
											<rect
												class="pe-area pe-stroke"
												x={shape.x}
												y={shape.y}
												width={shape.w}
												height={shape.h}
												stroke-width={shape.stroke}
											/>
										{:else if shape.kind === 'ellipse'}
											<ellipse
												class="pe-hit pe-hit-shape"
												cx={shape.cx}
												cy={shape.cy}
												rx={shape.w / 2}
												ry={shape.h / 2}
											/>
											<ellipse
												class="pe-area pe-stroke"
												cx={shape.cx}
												cy={shape.cy}
												rx={shape.rx}
												ry={shape.ry}
												stroke-width={shape.stroke}
											/>
										{:else if shape.kind === 'arrow'}
											<line
												class="pe-hit pe-hit-line"
												x1={shape.x1}
												y1={shape.y1}
												x2={shape.x2}
												y2={shape.y2}
												stroke-width={shape.hitStroke}
											/>
											<line
												class="pe-stroke pe-arrow"
												x1={shape.x1}
												y1={shape.y1}
												x2={shape.x2}
												y2={shape.y2}
												stroke-width={shape.stroke}
											/>
											<path
												class="pe-arrow"
												d={shape.head}
												stroke-width={shape.stroke}
											/>
										{:else if shape.kind === 'blackout'}
											<rect
												class="pe-hit pe-hit-shape"
												x={shape.x}
												y={shape.y}
												width={shape.w}
												height={shape.h}
											/>
											<rect class="pe-blackout" x={shape.x} y={shape.y} width={shape.w} height={shape.h} />
											<rect
												class="pe-blackout-outline"
												x={shape.x}
												y={shape.y}
												width={shape.w}
												height={shape.h}
												stroke-width={shape.stroke}
											/>
										{:else if shape.kind === 'label' || shape.kind === 'note'}
											{#if shape.card}
												<rect
													class="pe-hit pe-hit-shape"
													x={shape.x}
													y={shape.y}
													width={shape.card.width}
													height={shape.card.height}
												/>
												<rect
													class="pe-card-bg"
													x={shape.x}
													y={shape.y}
													width={shape.card.width}
													height={shape.card.height}
													rx={Math.max(4, shape.card.fontSize * 0.35)}
													stroke-width={shape.cardStroke}
												/>
												<text
													class="pe-card-text"
													font-size={shape.card.fontSize}
													font-weight="500"
												>
													{#each shape.card.lines as line, i}
														<tspan
															x={shape.x + shape.card.pad}
															y={shape.y + shape.card.pad + i * shape.card.lineHeight}
															dominant-baseline="text-before-edge">{line}</tspan
														>
													{/each}
												</text>
											{/if}
										{/if}
									</g>
								{/each}
								{#if draftView}
									{#if draftView.kind === 'arrow'}
										<line
											class="pe-draft"
											x1={draftView.x1}
											y1={draftView.y1}
											x2={draftView.x2}
											y2={draftView.y2}
											stroke-width={draftView.stroke}
										/>
										<path
											class="pe-draft"
											d={draftView.head}
											stroke-width={draftView.stroke}
											fill="none"
										/>
									{:else if draftView.kind === 'ellipse'}
										<ellipse
											class="pe-draft"
											cx={draftView.x + draftView.w / 2}
											cy={draftView.y + draftView.h / 2}
											rx={draftView.w / 2}
											ry={draftView.h / 2}
											fill="none"
											stroke-width={draftView.stroke}
										/>
									{:else}
										<rect
											class="pe-draft"
											class:is-crop={draftView.kind === 'crop'}
											class:is-blackout={draftView.kind === 'blackout'}
											x={draftView.x}
											y={draftView.y}
											width={draftView.w}
											height={draftView.h}
											stroke-width={draftView.stroke}
										/>
									{/if}
								{/if}
							</svg>
						{/if}
					</div>
					<p class="pe-hint">{hintText}</p>
					{#if photoEditor.preview}
						<p class="pe-preview-caption">
							{m.photo_editor_preview_caption({
								width: String(croppedSize.width),
								height: String(croppedSize.height)
							})}
						</p>
					{/if}
				</div>

				<aside class="pe-side" aria-label={m.photo_legend_aria()}>
					<div class="pe-legend-head">
						<span>{m.photo_legend_title()}</span>
						<span class="pe-count font-mono tabular-nums">{legendItems.length}</span>
					</div>
					{#if legendItems.length === 0}
						<p class="pe-empty">{m.photo_empty_hint()}</p>
					{:else}
						<ul class="pe-legend">
							{#each legendViews as item (item.id)}
								<li
									class="pe-legend-item"
									class:is-selected={item.selected}
									draggable={item.numbered}
									ondragstart={(e) => {
										if (!item.numbered || item.n === null) {
											e.preventDefault();
											return;
										}
										const wire = formatPhotoMention(session.attachment.name, item.n);
										e.dataTransfer?.setData('text/plain', wire);
										if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
									}}
									onpointerenter={() => hoverAnnotation(item.id)}
									onpointerleave={() => hoverAnnotation(null)}
								>
									<button
										type="button"
										class="pe-legend-main"
										aria-label={m.photo_legend_select_aria({ label: item.label })}
										aria-pressed={item.selected}
										onclick={() => selectAnnotation(item.id)}
										onfocus={() => hoverAnnotation(item.id)}
										onblur={() => hoverAnnotation(null)}
									>
										{#if item.numbered}
											<span class="pe-num">{item.n}</span>
										{:else}
											<span class="pe-kind-icon" aria-hidden="true">
												{#if item.annotation.kind === 'blackout'}
													<IconLock />
												{:else if item.annotation.kind === 'label'}
													<IconRename />
												{:else if item.annotation.kind === 'note'}
													<IconNote />
												{:else}
													<IconArrowUp />
												{/if}
											</span>
										{/if}
										<span class="pe-legend-text">
											<span class="pe-legend-kind">{item.kindLabel}</span>
											{#if item.display}
												<span class="pe-legend-note">{item.display}</span>
											{/if}
										</span>
										{#if item.referenced}
											<span
												class="pe-ref-mark"
												title={m.photo_legend_mentioned()}
												aria-label={m.photo_legend_mentioned()}><IconAt /></span
											>
										{/if}
									</button>
									{#if item.numbered && item.n !== null}
										<Tooltip
											text={m.photo_legend_mention_action({ n: String(item.n) })}
											placement="top"
											offset={6}
										>
											<button
												type="button"
												class="pe-row-action"
												aria-label={m.photo_legend_mention_action({ n: String(item.n) })}
												disabled={photoEditor.saving}
												onclick={() => insertMention(item.annotation)}
											><IconAt /></button>
										</Tooltip>
									{/if}
									<Tooltip
										text={m.photo_legend_remove_aria({ label: item.label })}
										placement="top"
										offset={6}
									>
										<button
											type="button"
											class="pe-row-action pe-row-delete"
											aria-label={m.photo_legend_remove_aria({ label: item.label })}
											disabled={photoEditor.saving}
											onclick={() => deleteAnnotation(item.id)}
										><IconTrash /></button>
									</Tooltip>
								</li>
							{/each}
						</ul>
					{/if}
					{#if selected && selectedView}
						<div class="pe-selected">
							<div class="pe-selected-head">
								<span class="pe-selected-title">{m.photo_selected_title()}</span>
								<span class="pe-selected-name">{selectedView.label}</span>
								{#if selectedNumber !== null}
									<button
										type="button"
										class="ui-button ui-button-secondary ui-button-sm"
										onclick={() => insertMention(selected)}
									>
										<IconAt /> {m.photo_legend_mention_action({ n: String(selectedNumber) })}
									</button>
								{/if}
							</div>
							{#if selected.kind === 'blackout'}
								<p class="pe-blackout-note">{m.photo_blackout_note()}</p>
							{:else}
								<textarea
									bind:this={textEl}
									class="pe-text-input"
									rows={selected.kind === 'label' ? 1 : 2}
									aria-label={m.photo_note_label()}
									placeholder={textPlaceholder(selected)}
									disabled={photoEditor.saving}
									value={selected.text}
									onfocus={handleTextFocus}
									onblur={() => (textHistoryArmed = false)}
									oninput={handleTextInput}
								></textarea>
							{/if}
						</div>
					{/if}
				</aside>
			</div>

			<footer class="pe-footer">
				<div class="pe-status" role="status" aria-live="polite" class:is-error={!!errorText}>
					{#if errorText}
						{errorText}
					{:else if savedNotice}
						{m.photo_editor_applied()}
					{:else if photoEditor.lastMention}
						{m.photo_mention_inserted({ text: photoEditor.lastMention })}
					{/if}
				</div>
				<div class="pe-footer-actions">
					<button
						type="button"
						class="ui-button ui-button-secondary"
						aria-label={photoEditor.designAvailable
							? m.photo_editor_design()
							: m.photo_editor_design_unavailable()}
						disabled={!photoEditor.designAvailable || designBusy || photoEditor.saving}
						onclick={() => void openDesign()}
					>
						<IconExternalLink />
						{m.photo_editor_design()}
					</button>
					<button
						type="button"
						class="ui-button ui-button-secondary"
						aria-pressed={photoEditor.preview}
						disabled={photoEditor.saving}
						onclick={() => photoEditor.setPreview(!photoEditor.preview)}
					>
						{#if photoEditor.preview}
							<IconRename />
							{m.photo_editor_edit_toggle()}
						{:else}
							<IconViewPreview />
							{m.photo_editor_preview_toggle()}
						{/if}
					</button>
					<button
						type="button"
						class="ui-button ui-button-primary"
						disabled={photoEditor.saving || photoEditor.status !== 'ready'}
						onclick={() => void apply()}
					>
						<IconCheck />
						{photoEditor.saving ? m.photo_editor_saving() : m.photo_editor_apply()}
					</button>
				</div>
			</footer>
		{/if}
	</div>
{/if}

<style>
	.photo-editor {
		height: 100%;
		min-height: 0;
		display: flex;
		flex-direction: column;
		background: var(--bg-base);
		color: var(--ink);
		container-type: inline-size;
		font-family: var(--font-ui, system-ui, sans-serif);
	}

	.pe-header {
		height: 32px;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 0 var(--space-1) 0 var(--space-3);
		border-bottom: 1px solid var(--line);
		background: var(--bg-sunken);
		flex-shrink: 0;
	}

	.pe-header :global(.composer-icon-btn) {
		--icon-size: 14px;
	}

	.pe-title {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		flex: 1;
		font-size: var(--text-label);
		font-weight: 550;
		--icon-size: 14px;
	}

	.pe-title svg {
		color: var(--brand-ink);
		flex-shrink: 0;
	}

	.pe-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.pe-meta {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		flex-shrink: 0;
	}

	.pe-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-3);
		flex: 1;
		padding: var(--space-4);
		color: var(--ink-muted);
		font-size: var(--text-label);
		text-align: center;
	}

	.pe-state-error {
		color: var(--danger);
	}

	.pe-spinner {
		width: 18px;
		height: 18px;
		border-radius: var(--radius-full);
		border: 2px solid var(--line-strong);
		border-top-color: var(--brand);
		animation: pe-spin 0.8s linear infinite;
	}

	@keyframes pe-spin {
		to {
			transform: rotate(360deg);
		}
	}

	.pe-toolbar {
		display: flex;
		align-items: center;
		gap: 2px;
		flex-wrap: wrap;
		padding: 6px var(--space-2);
		border-bottom: 1px solid var(--line);
		background: var(--bg-base);
		flex-shrink: 0;
	}

	.pe-tool {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 28px;
		padding: 0 8px;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-caption);
		cursor: pointer;
		transition: var(--transition-control);
		--icon-size: 13px;
	}

	.pe-tool:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.pe-tool.active {
		background: color-mix(in oklab, var(--brand) 16%, transparent);
		border-color: color-mix(in oklab, var(--brand) 45%, transparent);
		color: var(--ink);
	}

	.pe-tool:disabled {
		opacity: 0.4;
		cursor: default;
	}

	.pe-tool-icon {
		display: inline-flex;
	}

	.pe-tool-icon.rotate-arrow {
		transform: rotate(45deg);
	}

	.pe-toolbar-sep {
		width: 1px;
		height: 18px;
		margin: 0 4px;
		background: var(--line);
	}

	.pe-body {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(200px, 260px);
	}

	.pe-stage-pane {
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		background: var(--bg-sunken);
	}

	.pe-stage-wrap {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: var(--space-3);
		overflow: hidden;
	}

	.pe-svg {
		display: block;
		width: 100%;
		height: 100%;
		max-height: 100%;
		touch-action: none;
		user-select: none;
		cursor: crosshair;
		background: var(--bg-sunken);
		border-radius: var(--radius-md);
	}

	.pe-preview-img {
		display: block;
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		animation: pe-fade var(--dur-base) var(--ease-out);
	}

	@keyframes pe-fade {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	.pe-preview-busy,
	.pe-preview-error {
		position: absolute;
		padding: 5px 10px;
		border-radius: var(--radius-md);
		background: color-mix(in oklab, var(--bg-raised) 92%, transparent);
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.pe-preview-error {
		color: var(--danger);
	}

	.pe-hint {
		margin: 0;
		padding: 6px var(--space-3);
		border-top: 1px solid var(--line);
		background: var(--bg-base);
		color: var(--ink-faint);
		font-size: var(--text-caption);
		line-height: 1.35;
	}

	.pe-preview-caption {
		margin: 0;
		padding: 0 var(--space-3) 8px;
		background: var(--bg-base);
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.pe-side {
		min-height: 0;
		display: flex;
		flex-direction: column;
		border-left: 1px solid var(--line);
		background: var(--bg-base);
		overflow: auto;
		scrollbar-gutter: stable;
	}

	.pe-legend-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 8px 10px 6px;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.pe-count {
		font-weight: 400;
		color: var(--ink-faint);
	}

	.pe-empty {
		margin: 0;
		padding: 4px 10px 12px;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		line-height: 1.45;
	}

	.pe-legend {
		list-style: none;
		margin: 0;
		padding: 0 6px 6px;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.pe-legend-item {
		display: flex;
		align-items: stretch;
		gap: 2px;
		border-radius: var(--radius-md);
		border: 1px solid transparent;
		transition: background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.pe-legend-item:hover,
	.pe-legend-item.is-selected {
		background: var(--bg-raised);
		border-color: var(--line);
	}

	.pe-legend-item :global(.tooltip-wrapper) {
		display: flex;
		align-items: stretch;
	}

	.pe-legend-main {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: 1;
		min-width: 0;
		padding: 5px 6px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.pe-num,
	.pe-kind-icon {
		display: grid;
		place-items: center;
		flex-shrink: 0;
		min-width: 20px;
		height: 20px;
		padding: 0 4px;
		border-radius: var(--radius-full);
		background: var(--brand);
		color: var(--on-brand);
		font-size: var(--text-caption);
		font-weight: 700;
		--icon-size: 12px;
	}

	.pe-kind-icon {
		border-radius: var(--radius-sm);
		background: var(--bg-overlay);
		color: var(--ink-muted);
	}

	.pe-legend-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
		line-height: 1.3;
	}

	.pe-legend-kind {
		font-size: var(--text-caption);
		font-weight: 550;
		color: var(--ink);
	}

	.pe-legend-note {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.pe-ref-mark {
		display: inline-flex;
		color: var(--brand-ink);
		--icon-size: 12px;
	}

	.pe-row-action {
		display: grid;
		place-items: center;
		width: 24px;
		flex-shrink: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
		--icon-size: 12px;
		transition: var(--transition-control);
	}

	.pe-row-action:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.pe-row-delete:hover {
		color: var(--danger);
	}

	.pe-selected {
		margin-top: auto;
		padding: 8px 10px 10px;
		border-top: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.pe-selected-head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}

	.pe-selected-title {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.pe-selected-name {
		font-size: var(--text-caption);
		font-weight: 550;
		color: var(--ink);
		margin-right: auto;
	}

	.pe-text-input {
		width: 100%;
		min-height: 48px;
		resize: vertical;
		padding: 6px 8px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-label);
		line-height: 1.4;
		transition: border-color var(--dur-fast) var(--ease-out);
	}

	.pe-text-input:focus {
		border-color: var(--brand);
	}

	.pe-text-input::placeholder {
		color: var(--ink-faint);
	}

	.pe-blackout-note {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.45;
	}

	.pe-footer {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 42px;
		padding: 6px var(--space-3);
		border-top: 1px solid var(--line);
		background: var(--bg-raised);
		flex-shrink: 0;
	}

	.pe-status {
		flex: 1;
		min-width: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.pe-status.is-error {
		color: var(--danger);
	}

	.pe-footer-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 6px;
	}

	.pe-footer-actions :global(.ui-button) {
		white-space: nowrap;
	}

	/* SVG: forme selezionate, evidenziate e maniglie di presa. */
	.pe-ann {
		cursor: move;
	}

	.pe-hit {
		fill: transparent;
		stroke: transparent;
		pointer-events: all;
	}

	.pe-hit-line {
		pointer-events: stroke;
	}

	.pe-ann > :not(.pe-hit) {
		pointer-events: none;
	}

	.pe-point-disc {
		fill: var(--brand);
		stroke: var(--bg-sunken);
	}

	.pe-point-ring {
		fill: none;
		stroke: var(--brand);
		opacity: 0;
		transform-box: fill-box;
		transform-origin: center;
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.pe-ann.is-selected .pe-point-ring,
	.pe-ann.is-hovered .pe-point-ring,
	.pe-ann.is-highlighted .pe-point-ring {
		opacity: 0.9;
	}

	.pe-ann.is-selected .pe-point-disc {
		stroke: var(--ink);
	}

	.pe-point-num {
		fill: var(--on-brand);
		font-family: system-ui, sans-serif;
		font-weight: 700;
	}

	.pe-area {
		fill: var(--brand);
		fill-opacity: 0.08;
		stroke: var(--brand);
	}

	.pe-ann.is-selected .pe-area,
	.pe-ann.is-hovered .pe-area,
	.pe-ann.is-highlighted .pe-stroke {
		stroke: var(--ink);
	}

	.pe-arrow {
		stroke: var(--brand);
		fill: none;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.pe-ann.is-selected .pe-arrow,
	.pe-ann.is-hovered .pe-arrow,
	.pe-ann.is-highlighted .pe-arrow {
		stroke: var(--ink);
	}

	.pe-blackout {
		/* Censura opaca: segue il pozzo del tema come il resto dell'editor. */
		fill: var(--bg-sunken);
	}

	.pe-blackout-outline {
		fill: none;
		stroke: var(--brand);
		stroke-dasharray: 6 4;
		opacity: 0;
	}

	.pe-ann.is-selected .pe-blackout-outline,
	.pe-ann.is-hovered .pe-blackout-outline {
		opacity: 1;
	}

	.pe-card-bg {
		fill: var(--bg-overlay);
		fill-opacity: 0.88;
		stroke: transparent;
	}

	.pe-card-text {
		fill: var(--ink);
		font-family: var(--font-ui);
	}

	.pe-ann.is-selected .pe-card-bg,
	.pe-ann.is-hovered .pe-card-bg {
		stroke: var(--brand);
	}

	.pe-draft {
		fill: none;
		stroke: var(--brand);
		stroke-dasharray: 6 4;
		pointer-events: none;
	}

	.pe-draft.is-crop {
		stroke: var(--ink);
		fill: color-mix(in oklab, var(--bg-sunken) 30%, transparent);
	}

	.pe-draft.is-blackout {
		fill: var(--bg-sunken);
		stroke: var(--brand);
	}

	@container (max-width: 620px) {
		.pe-body {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: minmax(180px, 1fr) auto;
		}

		.pe-side {
			max-height: 40%;
			border-left: 0;
			border-top: 1px solid var(--line);
		}
	}

	@container (max-width: 460px) {
		.pe-tool-label {
			display: none;
		}

		.pe-tool {
			padding: 0 6px;
		}

		.pe-footer {
			flex-wrap: wrap;
		}

		.pe-status {
			flex-basis: 100%;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.pe-spinner {
			animation: none;
		}

		.pe-preview-img {
			animation: none;
		}

		.pe-tool,
		.pe-row-action,
		.pe-legend-item,
		.pe-point-ring {
			transition: none;
		}
	}
</style>
