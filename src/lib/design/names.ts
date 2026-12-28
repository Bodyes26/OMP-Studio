/** L'id che l'archivio da' a un design nuovo con questo nome, se e' libero. */
export function designSlug(name: string): string {
	return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'design';
}
