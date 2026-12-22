/** Constants shared by the browser uploader and the server routes. */
export const MAX_GLB_BYTES = 250 * 1024 * 1024;
/** Must stay below Vercel's 4.5 MB request body limit. */
export const GLB_CHUNK_BYTES = 2 * 1024 * 1024;
export const GLB_MAX_CHUNKS = Math.ceil(MAX_GLB_BYTES / GLB_CHUNK_BYTES);
export const GLB_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const glbChunkCount = (totalBytes: number) => Math.ceil(totalBytes / GLB_CHUNK_BYTES);
export const glbChunkSize = (index: number, totalBytes: number) =>
  Math.min(GLB_CHUNK_BYTES, totalBytes - index * GLB_CHUNK_BYTES);
