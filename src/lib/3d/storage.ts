import { mkdir, readFile, writeFile, stat } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";

/**
 * 3D model storage adapter (demo local implementation).
 *
 * GLB binaries NEVER live in the database and are NEVER written under
 * `public/` — unpublished drafts must not be web-reachable. Files are stored
 * in `storage/3d-models/` (outside the web root) and served exclusively
 * through `/api/3d-models/[id]/file`, which re-checks the row status on every
 * request (PUBLISHED only, or an ADMIN session for previews).
 *
 * PRODUCTION NOTE (Vercel/serverless): the serverless filesystem is ephemeral.
 * The interface below (`saveModelFile` / `readModelFile` / `modelFileExists`)
 * is the single seam to swap for an object-storage adapter (Cloudflare R2 or
 * Supabase Storage free tiers both fit; see docs/3D_SETUP_FA.md). The rest of
 * the system only ever handles opaque storage keys.
 */

export const MODEL_STORAGE_DIR = path.join(process.cwd(), "storage", "3d-models");
export const MAX_GLB_BYTES = 40 * 1024 * 1024; // 40 MB hard cap

/** Storage key = bare filename (validated before every use). */
export function isValidStorageKey(key: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(key) && !key.includes("..");
}

/** Unique, safe filename: <uuid>.glb (original name is never reused). */
export function newModelStorageKey(originalName: string): string {
  const lower = (originalName || "").toLowerCase();
  const ext = lower.endsWith(".glb") ? ".glb" : ".glb"; // GLB only, always normalized
  return `${randomUUID()}${ext}`;
}

export async function saveModelFile(key: string, data: Buffer): Promise<void> {
  if (!isValidStorageKey(key)) throw new Error("invalid storage key");
  await mkdir(MODEL_STORAGE_DIR, { recursive: true });
  await writeFile(path.join(MODEL_STORAGE_DIR, key), data);
}

export async function readModelFile(key: string): Promise<Buffer | null> {
  if (!isValidStorageKey(key)) return null;
  try {
    return await readFile(path.join(MODEL_STORAGE_DIR, key));
  } catch {
    return null;
  }
}

export async function modelFileExists(key: string): Promise<boolean> {
  if (!isValidStorageKey(key)) return false;
  try {
    const s = await stat(path.join(MODEL_STORAGE_DIR, key));
    return s.isFile() && s.size > 0;
  } catch {
    return false;
  }
}
