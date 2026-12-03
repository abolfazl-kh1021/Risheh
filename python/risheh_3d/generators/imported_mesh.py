"""Generator 6 — Imported Mesh (external GLB, e.g. multi-view scans or Blender work).

Loads an external GLB, reports what is inside (meshes, textures, bounds),
optionally re-scales / re-orients it, and re-exports a clean, named GLB.

HONESTY: this path never *creates* geometry — it validates, normalizes and
repackages. Where a sculpture's true form is needed and no external model
exists, the report says so and recommends multi-view reconstruction.
"""

from __future__ import annotations

import numpy as np
import trimesh

from .base import BaseGenerator


class ImportedMeshGenerator(BaseGenerator):
    def build(self, image_path):
        src = self.params.get("source_glb") or image_path
        if not src:
            raise ValueError("IMPORTED generator needs 'source_glb' (path to an existing .glb)")

        loaded = trimesh.load(src, force="scene", process=False)

        scale = self.p("scale", 1.0, minimum=0.0001, maximum=10000.0)
        rotate_z = self.p("rotate_z", 0.0, minimum=0.0, maximum=360.0)
        target_height_cm = self.params.get("target_height_cm")

        if abs(scale - 1.0) > 1e-9:
            for name, geom in loaded.geometry.items():
                geom.apply_scale(scale)
        if rotate_z:
            t = trimesh.transformations.rotation_matrix(
                np.radians(rotate_z), [0, 0, 1]
            )
            loaded.apply_transform(t)
        if target_height_cm:
            extents = loaded.extents
            longest = float(max(extents)) or 1.0
            k = (target_height_cm * self.SCALE) / longest
            for name, geom in loaded.geometry.items():
                geom.apply_scale(k)

        meshes = len(loaded.geometry)
        vertices = int(sum(len(g.vertices) for g in loaded.geometry.values()))
        faces = int(sum(len(g.faces) for g in loaded.geometry.values()))
        textured = int(
            sum(
                1
                for g in loaded.geometry.values()
                if getattr(g.visual, "kind", "") == "texture"
            )
        )

        extents_m = loaded.extents
        report = {
            "generator": "risheh_3d.imported_mesh",
            "meshes": meshes,
            "vertices": vertices,
            "faces": faces,
            "textured_meshes": textured,
            "bounds_cm": [round(e * 100, 1) for e in extents_m],
            "scale_applied": scale,
            "honesty": (
                "geometry comes from the supplied external model; risheh_3d does not "
                "validate its accuracy against the real object"
                if meshes
                else "EMPTY import — no geometry found in the source GLB"
            ),
            "recommendation": (
                "for sculptures without an external model, use multi-view photo "
                "reconstruction (e.g. Meshroom/Colmap, free) before IMPORTED upload"
            ),
        }

        scene = trimesh.Scene()
        for name, geom in loaded.geometry.items():
            scene.add_geometry(
                geom,
                node_name=f"Imported: {name}"[:60],
                geom_name=name[:60],
            )
        return scene, report
