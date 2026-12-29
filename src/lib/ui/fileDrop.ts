export function fileDrop(onFiles: (files: FileList) => void, onDragging: (active: boolean) => void) {
	return {
		ondragover(event: DragEvent) {
			if (!event.dataTransfer?.types.includes('Files')) return;
			event.preventDefault();
			onDragging(true);
		},
		ondragleave(event: DragEvent & { currentTarget: HTMLElement }) {
			if (!event.currentTarget.contains(event.relatedTarget as Node)) onDragging(false);
		},
		ondrop(event: DragEvent) {
			if (!event.dataTransfer?.files.length) return;
			event.preventDefault();
			onDragging(false);
			onFiles(event.dataTransfer.files);
		}
	};
}
