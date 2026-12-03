"""Risheh 3D Studio — command line interface.

Usage examples (run from the repo root, after `pip install -r requirements.txt`):

  # one framed artwork (cm dimensions, artwork photo as texture)
  python -m risheh_3d.cli generate \\
      --image product.jpg --type framed --width 42 --height 60 --depth 4.2 \\
      --medallion --out model.glb

  # a rug slab
  python -m risheh_3d.cli generate --image rug.jpg --type textile \\
      --width 180 --height 120 --thickness 1.4 --out rug.glb

  # validate / inspect before uploading to the admin studio
  python -m risheh_3d.cli validate model.glb

  # batch (jobs.json: [{"image":..., "type":..., "out":..., "params":{...}}, ...])
  python -m risheh_3d.cli batch --manifest jobs.json --report batch-report.json

Exit codes: 0 ok, 1 generation/validation failure, 2 bad arguments.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import VALID_PRODUCT_TYPES, generate_3d_model
from .validation.glb_validator import validate_glb

# CLI name → internal type
TYPE_MAP = {
    "framed": "framed",
    "framed_artwork": "framed",
    "flat": "flat",
    "flat_artwork": "flat",
    "plate": "plate",
    "decorative_plate": "plate",
    "textile": "textile",
    "rug": "textile",
    "pottery": "pottery",
    "vase": "pottery",
    "imported": "imported",
}


def cmd_generate(args) -> int:
    params = {}
    if args.params_json:
        params.update(json.loads(Path(args.params_json).read_text(encoding="utf-8")))
    for key in ("width", "height", "depth", "thickness", "diameter", "frame_width",
                "rim_height", "frame_depth", "border_width", "artwork_inset",
                "texture_res", "medallion_radius", "base_diameter", "max_diameter",
                "neck_diameter", "opening_diameter", "rim_thickness", "scale",
                "rotate_z", "target_height_cm"):
        val = getattr(args, key, None)
        if val is not None:
            params[key] = val
    if args.medallion:
        params["medallion"] = True

    ptype = TYPE_MAP.get(args.type.lower())
    if ptype is None:
        print(f"✗ unknown --type '{args.type}' — choose from {VALID_PRODUCT_TYPES}", file=sys.stderr)
        return 2

    try:
        report = generate_3d_model(
            image_path=args.image,
            product_type=ptype,
            parameters=params,
            output_path=args.out,
        )
    except Exception as e:  # noqa: BLE001 — admin-facing error report
        print(f"✗ generation failed: {e}", file=sys.stderr)
        if args.out and Path(args.out).exists():
            # never leave an empty/failed file behind
            Path(args.out).unlink(missing_ok=True)
        return 1

    print(f"✓ model written: {report['output']}")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


def cmd_validate(args) -> int:
    report = validate_glb(args.model)
    ok = report["valid"]
    print(json.dumps(report, ensure_ascii=False, indent=2))
    print(("✓ VALID GLB — ready for upload to Risheh 3D Studio" if ok else "✗ INVALID GLB"),
          file=sys.stderr)
    return 0 if ok else 1


def cmd_batch(args) -> int:
    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    jobs = manifest if isinstance(manifest, list) else manifest.get("jobs", [])
    results = []
    failed = 0
    for job in jobs:
        entry = {"image": job.get("image"), "out": job.get("out"), "type": job.get("type")}
        try:
            report = generate_3d_model(
                image_path=job.get("image"),
                product_type=job.get("type", "framed"),
                parameters=job.get("params", {}),
                output_path=job.get("out"),
            )
            entry.update(ok=True, report=report)
        except Exception as e:  # noqa: BLE001
            failed += 1
            entry.update(ok=False, error=str(e))
        results.append(entry)

    if args.report:
        Path(args.report).write_text(
            json.dumps({"total": len(jobs), "failed": failed, "results": results},
                       ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
    for r in results:
        mark = "✓" if r.get("ok") else "✗"
        print(f"{mark} {r['image']} → {r['out']}" + ("" if r.get("ok") else f"  ({r.get('error')})"))
    print(f"batch done: {len(jobs) - failed}/{len(jobs)} succeeded")
    return 1 if failed else 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="risheh3d", description="Risheh Procedural 3D Studio CLI")
    sub = p.add_subparsers(dest="cmd", required=True)

    g = sub.add_parser("generate", help="generate a GLB from a product photo + parameters")
    g.add_argument("--image", help="product photo (PNG/JPG/JPEG/WEBP); omit for --type imported")
    g.add_argument("--type", required=True, help="framed | flat | plate | textile | pottery | imported")
    g.add_argument("--out", required=True, help="output .glb path")
    for flag in ("width", "height", "depth", "thickness", "diameter", "frame_width",
                 "rim_height", "frame_depth", "border_width", "artwork_inset",
                 "texture_res", "medallion_radius", "base_diameter", "max_diameter",
                 "neck_diameter", "opening_diameter", "rim_thickness", "scale",
                 "rotate_z", "target_height_cm"):
        g.add_argument(f"--{flag.replace('_', '-')}", default=None,
                       help=f"{flag} parameter (see generator docs)")
    g.add_argument("--medallion", action="store_true", help="add the central medallion (framed)")
    g.add_argument("--params-json", default=None, help="extra parameters JSON file")

    v = sub.add_parser("validate", help="validate a GLB before uploading")
    v.add_argument("model", help="path to the .glb file")

    b = sub.add_parser("batch", help="batch-generate from a JSON manifest")
    b.add_argument("--manifest", required=True)
    b.add_argument("--report", default="batch-report.json")
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    if args.cmd == "generate":
        return cmd_generate(args)
    if args.cmd == "validate":
        return cmd_validate(args)
    return cmd_batch(args)


if __name__ == "__main__":
    sys.exit(main())
