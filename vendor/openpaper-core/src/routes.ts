/**
 * Every address one part of OpenPaper uses to reach another: the server's HTTP and WebSocket routes, the URL
 * schemes stored in documents, and the editor's hash routes. The server, the editor, the render runtimes and the
 * agent tools build and parse them from here.
 */

// ---- server routes --------------------------------------------------------------------------------------

/** Editors' WebSocket. */
export const WS_PATH = '/ws';
/** MCP over streamable HTTP. */
export const MCP_PATH = '/mcp';
export const HEALTH_PATH = '/api/health';
export const SHUTDOWN_PATH = '/api/shutdown';
/** POST a file; answers `{ url, width, height }`. */
export const UPLOAD_PATH = '/api/upload';
/** File thumbnails for the home screen: `<route><fileId>.webp`. */
export const THUMBNAIL_ROUTE = '/api/thumbnails/';
/** Content-addressed media the server stores (`/media/<hash>.<ext>`). Stored documents contain these URLs. */
export const MEDIA_ROUTE = '/media/';
/** Internal render documents for the headless renderer: `<route><token>`. */
export const RENDER_ROUTE = '/__render/';
/** Script that mounts shader layers in render documents. */
export const SHADER_RUNTIME_PATH = '/__op/shaders.js';
/** Script that draws Lottie layers in render documents. */
export const LOTTIE_RUNTIME_PATH = '/__op/lottie.js';
/** An Embed layer's own HTML: `<route><fileId>/<nodeId>`. */
export const EMBED_ROUTE = '/__op/embed/';
/** A local image file (`paper-asset://`) served to the browser: `<route>?path=<path>`. */
export const LOCAL_ASSET_ROUTE = '/local-asset';

/** An Embed layer's frame URL (the `v` parameter changes with its HTML, so the frame reloads). */
export function embedPath(fileId: string, nodeId: string, version: string): string {
  return `${EMBED_ROUTE}${encodeURIComponent(fileId)}/${encodeURIComponent(nodeId)}?v=${version}`;
}

/** File and node id of an embed path, or null. */
export function parseEmbedPath(path: string): { fileId: string; nodeId: string } | null {
  if (!path.startsWith(EMBED_ROUTE)) return null;
  const [fileId, nodeId] = path.slice(EMBED_ROUTE.length).split('/').map((p) => decodeURIComponent(p));
  return fileId && nodeId ? { fileId, nodeId } : null;
}

// ---- URL schemes stored in documents --------------------------------------------------------------------

/** A file on the user's computer (agents write these; the server serves them through LOCAL_ASSET_ROUTE). */
export const PAPER_ASSET_SCHEME = 'paper-asset://';
/** An image to generate with AI: `paper-gen://<prompt>`. */
export const PAPER_GEN_SCHEME = 'paper-gen://';
/** An image fill of a Figma layer: `figma-image://<fileKey>/<hash>` (the server resolves it with Figma's API). */
export const FIGMA_IMAGE_SCHEME = 'figma-image://';

export function localAssetPath(assetUrl: string): string {
  return `${LOCAL_ASSET_ROUTE}?path=${encodeURIComponent(assetUrl.slice(PAPER_ASSET_SCHEME.length))}`;
}

export function isGenerationUrl(url: string): boolean {
  return url.startsWith(PAPER_GEN_SCHEME);
}

// ---- editor routes (in the URL hash) --------------------------------------------------------------------

export type EditorRoute =
  | { name: 'home' }
  /** `version`: a commit of the file, shown read-only. */
  | { name: 'file'; fileId: string; pageId?: string; nodeId?: string; version?: string }
  | { name: 'site'; siteId: string };

/** The hash for a route: `#/`, `#/file/<id>[/<page>[/<node>]]`, `#/file/<id>/version/<commit>`, `#/site/<id>`. */
export function editorHash(route: EditorRoute): string {
  const part = encodeURIComponent;
  if (route.name === 'site') return `#/site/${part(route.siteId)}`;
  if (route.name === 'home') return '#/';
  if (route.version) return `#/file/${part(route.fileId)}/version/${part(route.version)}`;
  let hash = `#/file/${part(route.fileId)}`;
  if (route.pageId) {
    hash += `/${part(route.pageId)}`;
    if (route.nodeId) hash += `/${part(route.nodeId)}`;
  }
  return hash;
}

function decodePart(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Parse a hash (`#/file/…`) or a hash's path (`/file/…`). Anything unknown is home. */
export function parseEditorHash(hash: string): EditorRoute {
  const parts = hash.replace(/^#?\/?/, '').split(/[?]/)[0]!.split('/').filter(Boolean).map(decodePart);
  if (parts[0] === 'file' && parts[1] && parts[2] === 'version' && parts[3]) return { name: 'file', fileId: parts[1], version: parts[3] };
  if (parts[0] === 'file' && parts[1]) return { name: 'file', fileId: parts[1], pageId: parts[2], nodeId: parts[3] };
  if (parts[0] === 'site' && parts[1]) return { name: 'site', siteId: parts[1] };
  return { name: 'home' };
}
