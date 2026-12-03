#!/usr/bin/env python3
"""Package the Risheh project into download/Risheh-updated.zip (v0.16.0)."""
import os
import zipfile
from pathlib import Path

ROOT = Path("/home/z/my-project")
OUT = ROOT / "download" / "Risheh-updated.zip"

EXCLUDE_DIRS = {
    "node_modules", ".next", ".git", "download", "skills", "upload",
    "mini-services", ".turbo", "tests-results", "storage", "db",
    "tool-results", "agent-ctx", ".vercel",
}
EXCLUDE_FILES = {
    "dev.log", "tsconfig.tsbuildinfo", "next-env.d.ts", ".DS_Store",
    "IMAGE-CHANGES-REPORT.md",
}
EXCLUDE_EXT = {".log", ".db-journal", ".db", ".tsbuildinfo"}


def excluded(rel: str, name: str) -> bool:
    if name in EXCLUDE_FILES:
        return True
    if Path(rel).suffix.lower() in EXCLUDE_EXT:
        return True
    return False


def main() -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    if OUT.exists():
        OUT.unlink()

    count = 0
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for dirpath, dirnames, filenames in os.walk(ROOT):
            # prune excluded directories in-place — ONLY at the top level so
            # nested dirs like src/app/api/admin/3d-models/upload/ survive
            depth = len(Path(dirpath).relative_to(ROOT).parts)
            if depth == 0:
                dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS]
            for fn in filenames:
                full = Path(dirpath) / fn
                rel = full.relative_to(ROOT)
                if excluded(str(rel), fn):
                    continue
                z.write(full, arcname=str(rel))
                count += 1

    size_mb = OUT.stat().st_size / 1024 / 1024
    print(f"zip written: {OUT} | {count} files | {size_mb:.1f} MB")

    # ---- verification pass ----
    with zipfile.ZipFile(OUT) as z:
        names = set(z.namelist())
        must_have = [
            ".env",
            "package.json", "prisma/schema.prisma", "prisma/schema.postgres.prisma",
            "prisma/seed.ts", "prisma/seed-assets/demo-framed-monajat.glb",
            "prisma/seed-assets/demo-textile-shikargah.glb",
            "src/lib/actions/plans.ts", "src/lib/3d/permissions.ts",
            "src/lib/3d/storage.ts", "src/lib/3d/glb.ts",
            "src/components/3d/Product3DViewer.tsx",
            "src/components/storefront/HeroCarousel.tsx",
            "src/risheh/views/AdminStudio3DSection.tsx",
            "src/risheh/views/AdminPlansSection.tsx",
            "src/risheh/views/DashboardView.tsx",
            "src/risheh/views/ProductView.tsx",
            "src/app/api/admin/3d-models/upload/route.ts",
            "src/app/api/3d-models/[id]/file/route.ts",
            "python/risheh_3d/__init__.py", "python/risheh_3d/cli.py",
            "python/risheh_3d/generators/framed_artwork.py",
            "python/requirements.txt",
            "notebooks/Risheh_3D_Studio_Colab.ipynb",
            "docs/3D_ARCHITECTURE.md", "docs/3D_SETUP_FA.md",
            "docs/CHANGELOG.md", "docs/CHANGES-FA.md",
            "public/assets/img/hero/hero-1-mobile.webp",
        ]
        missing = [m for m in must_have if m not in names]
        must_not = [
            n for n in names
            if n.startswith(("node_modules/", ".next/", "upload/", "storage/", "db/"))
            or n.endswith((".log", ".db", ".db-journal"))
        ]
        # content spot-checks
        plans_src = z.read("src/lib/actions/plans.ts").decode("utf8")
        carousel = z.read("src/components/storefront/HeroCarousel.tsx").decode("utf8")
        seed = z.read("prisma/seed.ts").decode("utf8")
        print("missing files:", missing or "NONE")
        print("junk files:", must_not[:5] if must_not else "NONE")
        print("purchasePlanAction present:", "purchasePlanAction" in plans_src)
        print("DRAG_ACTIVATE present:", "DRAG_ACTIVATE" in carousel)
        print("seed 3D block present:", "demo-framed-monajat.glb" in seed)
        print("PlanPurchase in schema:", "model PlanPurchase" in z.read("prisma/schema.prisma").decode("utf8"))
        print("Product3DModel in postgres schema:", "model Product3DModel" in z.read("prisma/schema.postgres.prisma").decode("utf8"))
        bad = z.testzip()
        print("zip integrity:", "OK" if bad is None else f"CORRUPT at {bad}")


if __name__ == "__main__":
    main()
