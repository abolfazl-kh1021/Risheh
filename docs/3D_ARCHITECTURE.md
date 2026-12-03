# Risheh 3D Studio — Technical Architecture

> نمای ۳۶۰ درجه برای آثار — بسته تولید مدل رویه‌ای، استودیوی ادمین، گردش کار
> بازبینی/انتشار و نمایشگر فروشگاهی. راهنمای فارسی راه‌اندازی:
> [3D_SETUP_FA.md](3D_SETUP_FA.md)

## 1. System overview

```
┌──────────────────────────┐      ┌──────────────────────────────┐
│  python/risheh_3d        │      │  Risheh Admin Panel          │
│  (offline, zero-cost)    │      │  #/admin → استودیو مدل       │
│                          │      │  سه‌بعدی                     │
│  Trimesh + NumPy + Pillow│      │                              │
│  6 geometry generators   │      │  1. pick product (Silver/    │
│  texture pipeline        │ ───▶ │     Gold plan only)          │
│  GLB exporter            │ GLB  │  2. configure + copy CLI/    │
│  CLI + validator         │      │     Colab command            │
└──────────────────────────┘      │  3. upload GLB               │
                                  │  4. validate (server)        │
┌──────────────────────────┐      │  5. preview → approve →      │
│  notebooks/              │      │     publish (manual)         │
│  Risheh_3D_Studio_Colab  │ ───▶ └──────────────┬───────────────┘
│  (batch processing)      │                     │
└──────────────────────────┘                     │ publish
                                                 ▼
┌─────────────────────────────────────────────────────────────┐
│  Storefront (#/product/<id>)                                │
│  ArtworkDTO.model3dUrl  ──▶  button «نمای سه‌بعدی ۳۶۰ درجه»  │
│  Product3DViewer.tsx (model-viewer 4.0.0, like the ref HTML)│
│  GET /api/3d-models/<id>/file  (PUBLISHED rows only)        │
└─────────────────────────────────────────────────────────────┘
```

## 2. Data model (`prisma/schema*.prisma` → `product_3d_models`)

| Field | Purpose |
| --- | --- |
| `productId` | FK → artworks (cascade delete) |
| `modelUrl` | **storage key** (filename) inside the storage adapter — never the binary |
| `generationMethod` | `PROCEDURAL` (python/risheh_3d) \| `IMPORTED` (external GLB) |
| `productType` | `FRAMED_ARTWORK` \| `FLAT_ARTWORK` \| `DECORATIVE_PLATE` \| `TEXTILE` \| `POTTERY` \| `IMPORTED` |
| `status` | lifecycle (below) |
| `width/height/depth` | approximate real dimensions (cm) — informational |
| `params` | JSON the generator was configured with |
| `metadata` | JSON **validation report** (meshes, faces, textures, bounds, warnings) |
| `version` | per-product revision counter (uploads create NEW versions) |

### Lifecycle (server-enforced)

```
PENDING ──upload──▶ READY_FOR_REVIEW ──approve──▶ APPROVED ──publish──▶ PUBLISHED
                        │                            ▲                    │
                     reject(with reason)         unpublish ◀─────────────┘
                        ▼                            │
                     REJECTED  (delete allowed)      └─── version kept forever
FAILED  (invalid GLB — report stored, delete allowed)
```

Rules baked into `src/app/api/admin/3d-models/[id]/route.ts`:

- only `APPROVED` models can be `publish`ed — **no auto-publish ever**;
- `unpublish` demotes `PUBLISHED → APPROVED` (the version is kept);
- `DELETE` is only allowed for `REJECTED` / `FAILED` / `PENDING` rows — approved
  and published versions are permanent history;
- rejection requires a written reason.

## 3. Access control & storage

- **Authorization**: every admin API route re-checks `getCurrentUser().role === "ADMIN"`
  (`src/lib/session.ts`). Client-side hiding is never the gate.
- **Gold gate**: `src/lib/3d/permissions.ts` → `checkProduct3dEligibility()`
  — the workshop behind the product must hold `gold` (updated 2026-12-03:
  the 360° program is a Gold-plan exclusive; Silver is no longer included).
  Enforced on upload; the admin UI merely reflects it with locks.
- **Storage**: `src/lib/3d/storage.ts` keeps GLBs in `storage/3d-models/`
  (OUTSIDE the web root). Drafts are unreachable by URL — the only public path
  is `GET /api/3d-models/[id]/file`, which serves:
  - `PUBLISHED` rows → anyone (cacheable);
  - any other row → ADMIN session only (`private, no-store`).
  - `?download=1` → `Content-Disposition: attachment` (admin convenience).
- **Serverless deployments**: the local FS is ephemeral on Vercel. Swap the
  three functions (`saveModelFile` / `readModelFile` / `modelFileExists`) for an
  object-storage adapter (Cloudflare R2 / Supabase Storage free tier). The DB
  stores opaque keys only. See `3D_SETUP_FA.md` §۵.

## 4. Python package (`python/risheh_3d/`)

```
python/risheh_3d/
├── __init__.py            # generate_3d_model() facade
├── cli.py                 # generate | validate | batch
├── requirements.txt       # trimesh, numpy, pillow  (no paid APIs)
├── generators/
│   ├── base.py            # param clamping (cm→m), texture loading
│   ├── framed_artwork.py  # ★ reference reproduction: backing board,
│   │                      #   recessed textured panel, beveled frame bars
│   │                      #   (real extruded profile), optional medallion
│   ├── flat_artwork.py    # canvas/panel slabs
│   ├── decorative_plate.py# revolved plate: domed face + raised rim + back
│   ├── textile.py         # rug slab with TRUE thickness (no fake fibers)
│   ├── pottery.py         # lathe profile vessel: belly, neck, rim, wall
│   └── imported_mesh.py   # normalize/re-export external GLB (scans/Blender)
├── geometry/primitives.py # box-with-face-texture, prism-from-profile,
│                          # revolve, textured cap disc, PBR material helper
├── textures/processor.py  # validate PNG/JPG/WEBP, aspect-safe letterboxing
│                          # (artwork is NEVER stretched), center crops
├── export/glb_exporter.py # trimesh Scene → GLB 2.0, embedded textures,
│                          # named nodes, refuses empty exports
└── validation/glb_validator.py  # GLB magic/chunks/meshes/textures report
```

Key engineering decisions:

1. **Materials**: trimesh's implicit material exports `metallicFactor=1` which
   renders near-black under model-viewer's neutral environment. Every visual
   goes through `pbr_visual()` → `metallic 0, roughness 0.85, doubleSided`.
2. **UV convention**: glTF texture `v` is top-down; all mappings flip
   (`v = 1 - up`) so photos never appear upside-down.
3. **Artwork aspect**: panel textures are letter-boxed on canvases whose aspect
   matches the panel — the original photo is never stretched.
4. **Units**: parameters in cm, geometry in metres (`SCALE = 0.01`) so Blender
   and model-viewer treat the export as real-world scale.
5. **Honesty**: reports carry explicit statements (e.g. the framed model's back
   is a documented plain backing board; textile does not fake fiber geometry;
   pottery from one photo is approximate). File validity ≠ reconstruction
   accuracy — the two are reported separately.

### CLI

```bash
pip install -r python/requirements.txt

python -m risheh_3d.cli generate --image product.jpg --type framed \
    --width 42 --height 60 --depth 4.2 --frame-width 4 --medallion --out model.glb
python -m risheh_3d.cli validate model.glb
python -m risheh_3d.cli batch --manifest jobs.json --report batch-report.json
```

`batch` never writes empty/partial files: a failed job is recorded in the
report with its error, and its output path is cleaned.

## 5. Frontend

- `src/components/3d/Product3DViewer.tsx` — Client Component; injects the
  model-viewer 4.0.0 module (same CDN build as the supplied reference HTML)
  exactly once, awaits `customElements.whenDefined`, renders fullscreen RTL
  modal with poster (= product photo), loading/slow/offline/error states,
  auto-rotate toggle and reset-turntable control.
- `src/risheh/views/ProductView.tsx` — 360° controls are **Gold-plan exclusive**:
  the real-model button appears only when `artwork.model3dUrl` exists (set by
  the data layer exclusively for PUBLISHED models of Gold workshops), and the
  photo-turntable «نمای ۳۶۰ درجه» shows only for Gold workshops that do not
  have a published model yet (it is superseded by the real model). Non-Gold
  products never render any 360° control.
- `src/lib/data.ts` — `loadPublicCatalog()` attaches `model3dUrl` from a single
  `PUBLISHED`-status query, and only for artworks whose seller holds the `gold`
  plan (defense in depth); the public catalog cache is invalidated on publish/
  unpublish/upload.

## 6. Admin Studio UI (`src/risheh/views/AdminStudio3DSection.tsx`)

1. **Product picker** — published artworks with plan badges; non-eligible shops
   render locked (`lock` icon) and are unclickable.
2. **Generator config** — template select with Persian hints, cm dimensions,
   framed extras (frame width, medallion), generation method, and a live
   **CLI/Colab command snippet** with copy button — the zero-cost pipeline:
   the admin runs it offline (Colab free tier or local Python) and uploads the
   resulting GLB.
3. **Upload** — multipart POST; server validates signature + structure; valid
   → `READY_FOR_REVIEW`, invalid → `FAILED` with the stored report (the file is
   still kept so the admin can inspect what was rejected).
4. **Version history** — per product: status chips (Persian), validation report
   (meshes/faces/textures/generator), actions: پیش‌نمایش (real viewer, drafts
   included), GLB download, تایید، انتشار، توقف انتشار، رد (reason modal)، حذف.

## 7. Testing status (sandbox run, 2026-12-03)

- ✅ All six generators produce valid GLBs (validated by both the Python and TS
  validators; framed: 8 meshes / 424 faces / 4 textures; plate, pottery, flat,
  textile, imported smoke-tested).
- ✅ Upload → validation → approve → publish API flow (seed demo models).
- ✅ `GET /api/3d-models/<published>/file` → 200 `model/gltf-binary`;
  draft row → **403** for anonymous callers.
- ✅ Storefront button appears on the published-model product and opens the
  viewer; `model-viewer` reports `loaded: true` and fetches the GLB (200).
- ⚠️ Headless-Chromium (SwiftShader) cannot rasterize WebGL content — the
  canvas stays dark in the CI screenshots. The supplied reference HTML renders
  identically dark in the same browser, confirming this is a sandbox artifact,
  not an implementation issue. Real browsers render the model (same library +
  same exporter as the user's working reference).
- ✅ Non-admin callers cannot list/upload/patch/delete (403 without ADMIN
  session — enforced server-side).
