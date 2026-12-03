"""Generator 1 — Framed Artwork (the reference reproduction, priority #1).

Reproduces the supplied Risheh reference GLB structure with real geometry:

  1. Backing Board        — solid box (the frame's back IS a real surface)
  2. Recessed Front Panel — box, its +z face textured with the artwork
  3. Black Beveled Frame  — 4 bars whose cross-section IS the bevel
                            (outer face → slope → inner face)
  4. Medallion Edge       — short cylinder ring (optional)
  5. Medallion Surface    — textured circular cap (optional)

Parameters (centimetres unless stated):
  width, height       artwork panel outer size (default 40 × 55)
  depth               total depth incl. frame (default 3.5)
  frame_width         frame bar width (default 4)
  frame_depth         frame front-to-back size (default = depth)
  border_width        flat bevel margin inside the bar (default 0.8)
  artwork_inset       recess of the panel behind frame front (default 0.9)
  medallion           add central medallion (bool)
  medallion_radius    fraction of panel min-dimension (default 0.24)
  frame_color         RGB tuple (default warm near-black charcoal)
  texture_res         texture long edge px (default 1024)

Backside honesty: the physical back of the real frame is unknown from a
single photo — the generator closes the model with the plain backing
board (a documented approximation, stated in every report).
"""

from __future__ import annotations

import trimesh

from ..geometry.primitives import pbr_visual, cap_disc, prism_from_profile, rot_z
from ..textures import processor as tex
from .base import BaseGenerator


class FramedArtworkGenerator(BaseGenerator):
    def build(self, image_path):
        m = self.SCALE  # cm → m

        width = self.p("width", 40.0, minimum=5, maximum=400) * m
        height = self.p("height", 55.0, minimum=5, maximum=400) * m
        depth = self.p("depth", 3.5, minimum=0.5, maximum=30) * m
        frame_w = self.p("frame_width", 4.0, minimum=0.5, maximum=30) * m
        frame_d = self.p("frame_depth", depth * 100, minimum=0.5, maximum=30) * m
        border_w = self.p("border_width", 0.8, minimum=0.0, maximum=10) * m
        inset = self.p("artwork_inset", 0.9, minimum=0.0, maximum=10) * m
        want_medallion = self.flag("medallion", False)
        med_frac = self.p("medallion_radius", 0.24, minimum=0.05, maximum=0.45)

        frame_color = self.params.get("frame_color", (30, 27, 25))
        if not isinstance(frame_color, (tuple, list)):
            try:
                frame_color = tuple(int(x) for x in str(frame_color).split(","))[:3]
            except Exception:
                frame_color = (30, 27, 25)
        frame_rgb = tuple(int(c) for c in frame_color[:3])

        img = self.load_image(image_path)

        scene = trimesh.Scene()
        stats = {"meshes": 0, "vertices": 0, "faces": 0}

        def add(mesh, name):
            scene.add_geometry(mesh, node_name=name, geom_name=name)
            stats["meshes"] += 1
            stats["vertices"] += len(mesh.vertices)
            stats["faces"] += len(mesh.faces)

        # ---- 1. backing board (closes the back — documented approximation)
        board = trimesh.creation.box(extents=[width, height, 0.3 * m])
        board.visual = pbr_visual(image=tex.solid_texture((238, 234, 226))
        )
        board.apply_translation([0, 0, 0.15 * m])
        add(board, "Backing Board")

        # ---- 2. recessed front artwork panel (artwork texture on +z)
        panel_w = width - 2 * frame_w
        panel_h = height - 2 * frame_w
        panel = trimesh.creation.box(extents=[panel_w, panel_h, 1.6 * m])
        panel.apply_translation([0, 0, depth - inset - 0.8 * m])
        # texture ONLY the +z face; sides/back take the artwork's edge tone
        panel = self._texture_front(panel, img, panel_w, panel_h)
        add(panel, "Front Artwork Panel")

        # ---- 3. beveled frame: 4 bars, cross-section = the bevel
        i_z = 0.2 * m            # back of the frame bars
        o = depth                # front plane of the frame
        bevel = min(border_w, (o - i_z) * 0.6)

        def bar_profile():
            """CCW cross-section in (cross, z): inner face → bevel → outer face."""
            half = frame_w / 2
            return [
                (-half, i_z),                 # inner back corner
                (-half + border_w, o - bevel),  # bevel start (inner top)
                (-half + border_w * 0.25, o),   # outer proud edge
                (half - border_w * 0.25, o),
                (half - border_w, o - bevel),
                (half, i_z),                  # outer back corner
            ]

        def make_bar(length):
            bar = prism_from_profile(bar_profile(), length)
            bar.apply_translation([0, -length / 2, 0])  # center on its axis
            bar.visual = pbr_visual(image=tex.solid_texture(frame_rgb)
            )
            return bar

        len_h = width                      # top/bottom bars run along X
        len_v = height - 2 * frame_w       # left/right bars run along Y

        for label, bar, off, horizontal in (
            ("Beveled Frame Top", make_bar(len_h), +(height / 2 - frame_w / 2), True),
            ("Beveled Frame Bottom", make_bar(len_h), -(height / 2 - frame_w / 2), True),
            ("Beveled Frame Right", make_bar(len_v), +(width / 2 - frame_w / 2), False),
            ("Beveled Frame Left", make_bar(len_v), -(width / 2 - frame_w / 2), False),
        ):
            if horizontal:
                bar.apply_transform(rot_z(-_HALF_PI))  # extrusion Y → X
            bar.apply_translation([0 if horizontal else off, off if horizontal else 0, 0])
            add(bar, label)

        # ---- 4+5. optional central medallion
        med_note = "none"
        if want_medallion and img is not None:
            med_r = min(panel_w, panel_h) * med_frac
            med_z = depth + 0.4 * m
            edge = trimesh.creation.cylinder(radius=med_r, height=0.5 * m, sections=64)
            edge.visual = pbr_visual(image=tex.solid_texture(frame_rgb)
            )
            edge.apply_translation([0, 0, med_z - 0.25 * m])
            add(edge, "Medallion Edge")

            surface = cap_disc(
                med_r * 0.94, med_z + 0.01 * m, sections=64, uv_radius=0.48
            )
            surface.visual = pbr_visual(uv=surface.visual.uv, image=tex.crop_center(img, size=512)
            )
            add(surface, "Medallion Surface")
            med_note = f"radius {med_r / m:.1f} cm"

        report = {
            "generator": "risheh_3d.framed_artwork",
            "meshes": stats["meshes"],
            "vertices": stats["vertices"],
            "faces": stats["faces"],
            "bounds_cm": [
                round(width / m, 1),
                round(height / m, 1),
                round(depth / m, 1),
            ],
            "panel_cm": [round(panel_w / m, 1), round(panel_h / m, 1)],
            "frame_width_cm": round(frame_w / m, 1),
            "medallion": med_note,
            "texture": (
                "embedded artwork photo" if img is not None else "none (missing/broken photo — plain materials)"
            ),
            "backside": "plain backing board — documented approximation (a single photo cannot reveal the real back)",
        }
        return scene, report

    @staticmethod
    def _texture_front(panel, img, panel_w, panel_h):
        """Face-texture the panel; artwork letter-boxed on a canvas whose
        aspect matches the panel — proportions NEVER stretch."""
        from ..geometry.primitives import box_with_face_texture

        if img is not None:
            res = 1024
            # canvas aspect = panel aspect; long edge capped at `res`
            if panel_w >= panel_h:
                cw, ch = res, max(1, round(res * panel_h / panel_w))
            else:
                ch, cw = res, max(1, round(res * panel_w / panel_h))
            canvas = tex.compose_panel_texture(img, cw, ch)
        else:
            canvas = None

        textured = box_with_face_texture(
            extents=list(panel.extents), image=canvas, face="+z"
        )
        textured.apply_translation(panel.bounds.mean(axis=0))
        return textured


_HALF_PI = 3.141592653589793 / 2.0
