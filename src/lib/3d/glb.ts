/**
 * GLB 2.0 binary validation — server-side structural check.
 *
 * A file is not valid merely because its extension is `.glb`. This validator
 * parses the GLB container (magic, version, chunks) and the embedded glTF
 * JSON (meshes, accessors, materials, images) and produces a human-readable
 * report.
 *
 * IMPORTANT HONESTY RULE (kept from the project brief): a successful
 * structural validation says NOTHING about reconstruction accuracy of the
 * physical object. File validity and reconstruction accuracy are separate
 * concepts; the report includes the geometry numbers so the reviewing admin
 * can judge plausibility themselves.
 */

export type GlbValidationReport = {
  valid: boolean;
  errors: string[];
  warnings: string[];
  fileBytes: number;
  gltfVersion: number | null;
  generator: string | null;
  meshCount: number;
  primitiveCount: number;
  vertexCount: number;
  faceCount: number; // triangles
  materialCount: number;
  textureCount: number; // embedded images
  boundsMin: [number, number, number] | null;
  boundsMax: [number, number, number] | null;
  externalBufferUris: string[]; // non-embedded buffers (must be empty for GLB)
};

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"

type GltfJson = {
  asset?: { version?: string; generator?: string };
  meshes?: Array<{ name?: string; primitives?: Array<{ mode?: number; attributes?: Record<string, number> }> }>;
  accessors?: Array<{ count?: number; type?: string; min?: number[]; max?: number[] }>;
  materials?: unknown[];
  images?: Array<{ mimeType?: string; bufferView?: number }>;
  buffers?: Array<{ uri?: string; byteLength?: number }>;
  extensionsUsed?: string[];
};

export function validateGlb(buf: Buffer): GlbValidationReport {
  const report: GlbValidationReport = {
    valid: false,
    errors: [],
    warnings: [],
    fileBytes: buf.length,
    gltfVersion: null,
    generator: null,
    meshCount: 0,
    primitiveCount: 0,
    vertexCount: 0,
    faceCount: 0,
    materialCount: 0,
    textureCount: 0,
    boundsMin: null,
    boundsMax: null,
    externalBufferUris: [],
  };

  if (buf.length < 20) {
    report.errors.push("فایل بیش از حد کوچک است و نمی‌تواند یک GLB معتبر باشد.");
    return report;
  }

  // --- container header ---
  const magic = buf.readUInt32LE(0);
  if (magic !== GLB_MAGIC) {
    report.errors.push("امضای فایل GLB نیست (magic glTF یافت نشد) — احتمالاً فایل گلیف یا glTF متنی است.");
    return report;
  }
  const version = buf.readUInt32LE(4);
  report.gltfVersion = version;
  if (version !== 2) {
    report.errors.push(`نسخه glTF باید ۲ باشد؛ نسخه دریافتی ${version} است.`);
    return report;
  }
  const totalLength = buf.readUInt32LE(8);
  if (totalLength > buf.length) {
    report.errors.push("طول اعلام‌شده GLB بیشتر از حجم واقعی فایل است (فایل ناقص).");
  }

  // --- JSON chunk ---
  const chunkLength = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== CHUNK_JSON) {
    report.errors.push("چانک اول GLB از نوع JSON نیست.");
    return report;
  }
  const jsonStart = 20;
  const jsonEnd = Math.min(jsonStart + chunkLength, buf.length);
  let json: GltfJson;
  try {
    json = JSON.parse(buf.subarray(jsonStart, jsonEnd).toString("utf8")) as GltfJson;
  } catch {
    report.errors.push("چانک JSON داخل GLB قابل تجزیه نیست (فایل خراب است).");
    return report;
  }

  report.generator = json.asset?.generator ?? null;
  if (!json.meshes || json.meshes.length === 0) {
    report.errors.push("هیچ مشی (mesh) در مدل وجود ندارد — GLB خالی.");
  }
  report.meshCount = json.meshes?.length ?? 0;
  report.materialCount = json.materials?.length ?? 0;
  report.textureCount = json.images?.length ?? 0;

  const accessors = json.accessors ?? [];
  let vertexCount = 0;
  let faceCount = 0;
  let primitiveCount = 0;
  const mins: number[][] = [];
  const maxs: number[][] = [];

  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      primitiveCount += 1;
      const posIdx = prim.attributes?.POSITION;
      const pos = posIdx != null ? accessors[posIdx] : undefined;
      if (!pos || !pos.count) {
        report.errors.push(`مش «${mesh.name ?? "بی‌نام"}» دارای POSITION معتبر نیست.`);
        continue;
      }
      vertexCount += pos.count;
      const mode = prim.mode ?? 4; // 4 = TRIANGLES
      if (mode === 4) {
        // For indexed primitives the index accessor count / 3 is the triangle
        // count; for non-indexed triangles POSITION count / 3.
        const indexAccessor = (prim as { indices?: number }).indices;
        const idx = indexAccessor != null ? accessors[indexAccessor] : undefined;
        faceCount += Math.floor((idx?.count ?? pos.count) / 3);
      }
      if (pos.min && pos.max) {
        mins.push(pos.min);
        maxs.push(pos.max);
      }
    }
  }

  report.primitiveCount = primitiveCount;
  report.vertexCount = vertexCount;
  report.faceCount = faceCount;
  if (mins.length > 0 && maxs.length > 0) {
    report.boundsMin = [
      Math.min(...mins.map((m) => m[0] ?? 0)),
      Math.min(...mins.map((m) => m[1] ?? 0)),
      Math.min(...mins.map((m) => m[2] ?? 0)),
    ];
    report.boundsMax = [
      Math.max(...maxs.map((m) => m[0] ?? 0)),
      Math.max(...maxs.map((m) => m[1] ?? 0)),
      Math.max(...maxs.map((m) => m[2] ?? 0)),
    ];
  }

  // --- buffers must be embedded ---
  for (const b of json.buffers ?? []) {
    if (b.uri) report.externalBufferUris.push(b.uri);
  }
  if (report.externalBufferUris.length > 0) {
    report.errors.push("GLB نباید به فایل بافر خارجی (.bin) ارجاع دهد — بافر باید داخل خود فایل جاسازی شده باشد.");
  }

  // --- textures embedded ---
  if (report.textureCount === 0) {
    report.warnings.push("مدل هیچ تکسچری ندارد؛ در نمایشگر فقط متریال خام دیده می‌شود.");
  }
  for (const img of json.images ?? []) {
    if (img.bufferView == null) {
      report.warnings.push("یکی از تکسچرها به‌جای جاسازی داخل فایل با URI خارجی ارجاع شده است.");
    }
  }

  // --- degenerate geometry ---
  if (report.vertexCount > 0 && report.faceCount === 0) {
    report.warnings.push("مش دارای رأس است اما هیچ وجه مثلثی ندارد (نمایش ممکن است خالی باشد).");
  }

  report.valid = report.errors.length === 0 && report.meshCount > 0 && report.vertexCount > 0;
  return report;
}

/** Sanity check used before writing the upload to disk (cheap early exit). */
export function glbSignatureOk(buf: Buffer): boolean {
  return buf.length >= 12 && buf.readUInt32LE(0) === GLB_MAGIC;
}
